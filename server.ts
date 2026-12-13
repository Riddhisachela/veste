import "dotenv/config";
import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  ApiError,
  VISION_MODEL,
  checkUserPhoto,
  classifyGarment,
  critiqueTryOnOutfit,
  detectHeadContour,
  parseDataUrl,
  sanitizeShortText,
  suggestWardrobeMixes,
  toHttpError,
} from "./server/gemini.ts";
import type { MixInputItem } from "./server/gemini.ts";
import {
  VtonError,
  generateOpenSourceMixTryOn,
  generateOpenSourceTryOn,
  normalizeCategory,
  normalizePhotoType,
} from "./server/vton.ts";
import type { MixGarmentLayer, VtonCategory } from "./server/vton.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = 3000;

// Sliding-window rate limit for virtual try-on endpoints (per client IP)
const TRY_ON_WINDOW_MS = 10 * 60 * 1000;
const TRY_ON_MAX_REQUESTS = 14;
const tryOnHits = new Map<string, number[]>();

function checkTryOnRateLimit(req: express.Request): number | null {
  const forwarded = req.headers["x-forwarded-for"];
  const ip =
    (typeof forwarded === "string" ? forwarded.split(",")[0]?.trim() : "") ||
    req.socket.remoteAddress ||
    "local";
  const now = Date.now();
  const recent = (tryOnHits.get(ip) ?? []).filter((ts) => now - ts < TRY_ON_WINDOW_MS);
  if (recent.length >= TRY_ON_MAX_REQUESTS) {
    const oldest = recent[0];
    return Math.max(1, Math.ceil((TRY_ON_WINDOW_MS - (now - oldest)) / 1000));
  }
  recent.push(now);
  tryOnHits.set(ip, recent);
  if (tryOnHits.size > 500) {
    for (const [key, list] of tryOnHits.entries()) {
      const kept = list.filter((ts) => now - ts < TRY_ON_WINDOW_MS);
      if (kept.length === 0) tryOnHits.delete(key);
      else tryOnHits.set(key, kept);
    }
  }
  return null;
}

function categoryFromGarmentType(type: string, explicit?: unknown): VtonCategory {
  if (explicit === "tops" || explicit === "bottoms" || explicit === "one-pieces") {
    return explicit;
  }
  if (type === "Bottom" || type === "Skirt") return "bottoms";
  if (type === "Dress" || type === "Jumpsuit" || type === "Set") return "one-pieces";
  return "tops";
}

function sendSse(res: express.Response, payload: Record<string, unknown>) {
  if (res.writableEnded || res.destroyed) return;
  res.write(`data: ${JSON.stringify(payload)}\n\n`);
}

async function startServer() {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", 1);
  app.use(express.json({ limit: "25mb" }));

  // Prevent intermediate caching of user photos and try-on payloads
  app.use("/api", (_req, res, next) => {
    res.setHeader("Cache-Control", "no-store, max-age=0");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    next();
  });

  app.post("/api/check-photo", async (req, res) => {
    try {
      const image = parseDataUrl(req.body?.personImage, "person photo");
      const result = await checkUserPhoto(image);
      res.json(result);
    } catch (error) {
      const httpErr = toHttpError(error, VISION_MODEL);
      res.status(httpErr.status).json({ error: httpErr.message });
    }
  });

  app.post("/api/try-on", async (req, res) => {
    const wantsStream = req.headers.accept?.includes("text/event-stream");
    let personImage;
    let garmentImage;
    try {
      personImage = parseDataUrl(req.body?.personImage, "person photo");
      garmentImage = parseDataUrl(req.body?.garmentImage, "garment photo");
    } catch (error) {
      const httpErr = error instanceof ApiError ? error : new ApiError(400, "Invalid image upload.");
      res.status(httpErr.status).json({ error: httpErr.message, code: "INVALID_IMAGE" });
      return;
    }

    const retryAfter = checkTryOnRateLimit(req);
    if (retryAfter !== null) {
      res.setHeader("Retry-After", String(retryAfter));
      res.status(429).json({
        error: `Too many try-on requests in a short window. Please wait ${retryAfter} seconds before trying again.`,
        code: "RATE_LIMITED",
        retryAfterSeconds: retryAfter,
      });
      return;
    }

    const category = normalizeCategory(req.body?.category);
    const photoType = normalizePhotoType(req.body?.photoType);
    const description = sanitizeShortText(req.body?.description, "clothing item", 80);

    const abortController = new AbortController();
    res.on("close", () => {
      if (!res.writableEnded) {
        abortController.abort();
      }
    });

    if (wantsStream) {
      res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
      res.setHeader("Connection", "keep-alive");
      res.setHeader("X-Accel-Buffering", "no");
      res.flushHeaders?.();
    }

    const heartbeat = wantsStream
      ? setInterval(() => {
          if (!res.writableEnded && !res.destroyed) {
            res.write(": keep-alive\n\n");
          }
        }, 10_000)
      : null;

    try {
      const output = await generateOpenSourceTryOn(
        personImage,
        garmentImage,
        { category, photoType, description },
        wantsStream
          ? (event) => sendSse(res, { type: "status", ...event })
          : undefined,
        abortController.signal,
      );

      if (wantsStream) {
        sendSse(res, {
          type: "result",
          resultImage: output.dataUrl,
          modelName: output.modelName,
          spaceId: output.spaceId,
        });
        res.end();
      } else {
        res.json({
          resultImage: output.dataUrl,
          modelName: output.modelName,
          spaceId: output.spaceId,
        });
      }
    } catch (error) {
      const vtonErr =
        error instanceof VtonError
          ? error
          : new VtonError(
              503,
              "SERVICE_UNAVAILABLE",
              "The free virtual try-on service is temporarily unavailable. Please try again shortly.",
            );
      if (vtonErr.code === "CANCELLED" || res.writableEnded || res.destroyed) {
        if (!res.writableEnded) res.end();
        return;
      }
      if (wantsStream) {
        sendSse(res, {
          type: "error",
          error: vtonErr.message,
          code: vtonErr.code,
          status: vtonErr.status,
          retryAfterSeconds: vtonErr.retryAfterSeconds,
        });
        res.end();
      } else {
        if (vtonErr.retryAfterSeconds) {
          res.setHeader("Retry-After", String(vtonErr.retryAfterSeconds));
        }
        res.status(vtonErr.status).json({
          error: vtonErr.message,
          code: vtonErr.code,
          retryAfterSeconds: vtonErr.retryAfterSeconds,
        });
      }
    } finally {
      if (heartbeat) clearInterval(heartbeat);
    }
  });

  app.post("/api/try-on-mix", async (req, res) => {
    const wantsStream = req.headers.accept?.includes("text/event-stream");
    let personImage;
    let layers: MixGarmentLayer[];

    try {
      personImage = parseDataUrl(req.body?.personImage, "person photo");
      const rawGarments = Array.isArray(req.body?.garments)
        ? req.body.garments
        : Array.isArray(req.body?.garmentImages)
          ? req.body.garmentImages.map((img: unknown) => ({ image: img }))
          : [];
      if (rawGarments.length < 2 || rawGarments.length > 3) {
        res.status(400).json({
          error: "Select between 2 and 3 saved garments to try on a combination.",
          code: "INVALID_IMAGE",
        });
        return;
      }
      layers = rawGarments.map((entry: unknown, idx: number) => {
        const rec = (entry && typeof entry === "object"
          ? entry
          : {}) as Record<string, unknown>;
        const garmentType = sanitizeShortText(rec.garmentType, "Top", 24);
        return {
          image: parseDataUrl(rec.image, `garment ${idx + 1}`),
          garmentType,
          label: sanitizeShortText(rec.label, `garment ${idx + 1}`, 48),
          category: categoryFromGarmentType(garmentType, rec.category),
          photoType: normalizePhotoType(rec.photoType),
        };
      });
    } catch (error) {
      const httpErr = error instanceof ApiError ? error : new ApiError(400, "Invalid mix request.");
      res.status(httpErr.status).json({ error: httpErr.message, code: "INVALID_IMAGE" });
      return;
    }

    const retryAfter = checkTryOnRateLimit(req);
    if (retryAfter !== null) {
      res.setHeader("Retry-After", String(retryAfter));
      res.status(429).json({
        error: `Too many try-on requests in a short window. Please wait ${retryAfter} seconds before trying again.`,
        code: "RATE_LIMITED",
        retryAfterSeconds: retryAfter,
      });
      return;
    }

    const abortController = new AbortController();
    res.on("close", () => {
      if (!res.writableEnded) {
        abortController.abort();
      }
    });

    if (wantsStream) {
      res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
      res.setHeader("Connection", "keep-alive");
      res.setHeader("X-Accel-Buffering", "no");
      res.flushHeaders?.();
    }

    const heartbeat = wantsStream
      ? setInterval(() => {
          if (!res.writableEnded && !res.destroyed) {
            res.write(": keep-alive\n\n");
          }
        }, 10_000)
      : null;

    try {
      const output = await generateOpenSourceMixTryOn(
        personImage,
        layers,
        wantsStream
          ? (event) => sendSse(res, { type: "status", ...event })
          : undefined,
        abortController.signal,
      );

      if (wantsStream) {
        sendSse(res, {
          type: "result",
          resultImage: output.dataUrl,
          modelName: output.modelName,
          spaceId: output.spaceId,
        });
        res.end();
      } else {
        res.json({
          resultImage: output.dataUrl,
          modelName: output.modelName,
          spaceId: output.spaceId,
        });
      }
    } catch (error) {
      const vtonErr =
        error instanceof VtonError
          ? error
          : new VtonError(
              503,
              "SERVICE_UNAVAILABLE",
              "The free virtual try-on service could not finish layering this pairing. Please try again shortly.",
            );
      if (vtonErr.code === "CANCELLED" || res.writableEnded || res.destroyed) {
        if (!res.writableEnded) res.end();
        return;
      }
      if (wantsStream) {
        sendSse(res, {
          type: "error",
          error: vtonErr.message,
          code: vtonErr.code,
          status: vtonErr.status,
          retryAfterSeconds: vtonErr.retryAfterSeconds,
        });
        res.end();
      } else {
        if (vtonErr.retryAfterSeconds) {
          res.setHeader("Retry-After", String(vtonErr.retryAfterSeconds));
        }
        res.status(vtonErr.status).json({
          error: vtonErr.message,
          code: vtonErr.code,
          retryAfterSeconds: vtonErr.retryAfterSeconds,
        });
      }
    } finally {
      if (heartbeat) clearInterval(heartbeat);
    }
  });

  app.post("/api/style-critique", async (req, res) => {
    try {
      const resultImage = parseDataUrl(req.body?.resultImage, "try-on result");
      const occasion = sanitizeShortText(req.body?.occasion, "Everyday", 60);
      const critique = await critiqueTryOnOutfit(resultImage, occasion);
      res.json(critique);
    } catch (error) {
      const httpErr = toHttpError(error, VISION_MODEL);
      res.status(httpErr.status).json({ error: httpErr.message });
    }
  });

  app.post("/api/garment-info", async (req, res) => {
    try {
      const garmentImage = parseDataUrl(req.body?.garmentImage, "garment photo");
      const info = await classifyGarment(garmentImage);
      res.json(info);
    } catch (error) {
      const httpErr = toHttpError(error, VISION_MODEL);
      res.status(httpErr.status).json({ error: httpErr.message });
    }
  });

  app.post("/api/head-region", async (req, res) => {
    try {
      const originalImage = parseDataUrl(req.body?.originalImage, "original photo");
      const generatedImage = parseDataUrl(req.body?.generatedImage, "try-on result");
      const regions = await detectHeadContour(originalImage, generatedImage);
      res.json(regions);
    } catch (error) {
      const httpErr = toHttpError(error, VISION_MODEL);
      res.status(httpErr.status).json({ error: httpErr.message });
    }
  });

  app.post("/api/mix-wardrobe", async (req, res) => {
    try {
      const rawItems = Array.isArray(req.body?.items) ? req.body.items : [];
      if (rawItems.length < 2) {
        res.status(400).json({
          error: "Save at least 2 garments to your wardrobe first.",
        });
        return;
      }
      const items: MixInputItem[] = rawItems.slice(0, 12).map((entry: unknown, idx: number) => {
        const record = (typeof entry === "object" && entry !== null
          ? entry
          : {}) as Record<string, unknown>;
        return {
          id: sanitizeShortText(record.id, `item-${idx}`, 80),
          label: sanitizeShortText(record.label, "Saved piece", 48),
          garmentType: sanitizeShortText(record.garmentType, "Other", 24),
          color: sanitizeShortText(record.color, "Neutral", 32),
          occasion: sanitizeShortText(record.occasion, "Everyday", 40),
          image:
            typeof record.garmentImage === "string" && record.garmentImage.startsWith("data:")
              ? parseDataUrl(record.garmentImage, `wardrobe item ${idx + 1}`)
              : undefined,
        };
      });
      const occasion = sanitizeShortText(req.body?.occasion, "Versatile", 60);
      const suggestions = await suggestWardrobeMixes(items, occasion);
      res.json(suggestions);
    } catch (error) {
      const httpErr = toHttpError(error, VISION_MODEL);
      res.status(httpErr.status).json({ error: httpErr.message });
    }
  });

  // Catch invalid or oversized JSON payloads gracefully
  app.use(
    (
      err: { status?: number; type?: string; message?: string },
      req: express.Request,
      res: express.Response,
      next: express.NextFunction,
    ) => {
      if (req.path.startsWith("/api")) {
        if (err.type === "entity.too.large") {
          res.status(413).json({
            error: "The uploaded photo is too large. Please try a smaller image.",
            code: "INVALID_IMAGE",
          });
          return;
        }
        res.status(err.status ?? 400).json({
          error: "Invalid request payload.",
        });
        return;
      }
      next(err);
    },
  );

  if (process.env.NODE_ENV !== "production") {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, "dist");
    app.use(express.static(distDir));
    app.get("*", (_req, res) => {
      res.sendFile(path.join(distDir, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Veste server running on http://localhost:${PORT}`);
  });
}

startServer();
