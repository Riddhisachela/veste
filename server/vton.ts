import { createHash } from "node:crypto";
import { ApiError } from "./gemini.ts";
import type { ParsedImage } from "./gemini.ts";

export type VtonCategory = "tops" | "bottoms" | "one-pieces";
export type VtonPhotoType = "flat-lay" | "model";

export type VtonErrorCode =
  | "QUOTA_LIMIT"
  | "AUTH_ERROR"
  | "QUEUE_TIMEOUT"
  | "SERVICE_UNAVAILABLE"
  | "INVALID_IMAGE"
  | "CANCELLED";

export class VtonError extends ApiError {
  code: VtonErrorCode;
  retryAfterSeconds?: number;
  constructor(
    status: number,
    code: VtonErrorCode,
    message: string,
    retryAfterSeconds?: number,
  ) {
    super(status, message);
    this.code = code;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

interface GradioFileData {
  path: string;
  orig_name: string;
  mime_type: string;
  meta: { _type: "gradio.FileData" };
}

interface VtonProviderSpec {
  id: string;
  name: string;
  spaceId: string;
  host: string;
  apiPrefix: "/gradio_api" | "";
  endpoint: string;
  supportsCategories: readonly VtonCategory[];
  /**
   * Optional fallback Spaces that require verified Hugging Face authentication
   * before being attempted.
   */
  requiresValidAuth?: boolean;
  buildPayload: (
    personFile: GradioFileData,
    garmentFile: GradioFileData,
    opts: {
      category: VtonCategory;
      photoType: VtonPhotoType;
      description: string;
    },
  ) => unknown[];
  extractOutput: (data: unknown[]) => { url?: string; path?: string } | null;
}

const MAX_OUTPUT_BYTES = 12 * 1024 * 1024;
const UPLOAD_TIMEOUT_MS = 20_000;
const CALL_TIMEOUT_MS = 20_000;
const STREAM_TIMEOUT_MS = 85_000;
const DOWNLOAD_TIMEOUT_MS = 20_000;
const AUTH_CHECK_TIMEOUT_MS = 5_000;
const AUTH_CACHE_TTL_MS = 10 * 60 * 1000;
const AUTH_ERROR_COOLDOWN_MS = 15 * 60 * 1000;
const OPTIONAL_FALLBACK_ERROR_COOLDOWN_MS = 5 * 60 * 1000;
const MIN_QUOTA_COOLDOWN_MS = 2 * 60 * 1000;
const MAX_QUOTA_COOLDOWN_MS = 30 * 60 * 1000;

function readImageRef(entry: unknown): { url?: string; path?: string } | null {
  if (!entry || typeof entry !== "object") return null;
  const obj = entry as Record<string, unknown>;
  if (typeof obj.url === "string" || typeof obj.path === "string") {
    return {
      url: typeof obj.url === "string" ? obj.url : undefined,
      path: typeof obj.path === "string" ? obj.path : undefined,
    };
  }
  if (obj.image && typeof obj.image === "object") {
    return readImageRef(obj.image);
  }
  return null;
}

/**
 * Verified, genuinely free hosted open-source virtual try-on Spaces on Hugging
 * Face ZeroGPU.
 * - IDM-VTON is prioritized first for all upper-body/tops requests.
 * - FASHN VTON 1.5 and Leffa are strictly optional fallbacks used only when
 *   HF_TOKEN authentication passes verification and is not in cooldown.
 * - OOTDiffusion serves as an unauthenticated fallback for categories outside
 *   IDM-VTON or when primary Spaces hit ZeroGPU quota.
 */
const PROVIDERS: readonly VtonProviderSpec[] = [
  {
    id: "idm-vton",
    name: "IDM-VTON",
    spaceId: "yisol/IDM-VTON",
    host: "https://yisol-idm-vton.hf.space",
    apiPrefix: "",
    endpoint: "tryon",
    supportsCategories: ["tops"],
    buildPayload: (personFile, garmentFile, { description }) => [
      { background: personFile, layers: [], composite: null },
      garmentFile,
      description || "garment",
      true, // auto-mask
      false, // auto-crop
      28, // denoise_steps
      42, // seed
    ],
    extractOutput: (data) => readImageRef(data[0]),
  },
  {
    id: "idm-vton-mirror",
    name: "IDM-VTON (Mirror)",
    spaceId: "Nymbo/Virtual-Try-On",
    host: "https://nymbo-virtual-try-on.hf.space",
    apiPrefix: "",
    endpoint: "tryon",
    supportsCategories: ["tops"],
    buildPayload: (personFile, garmentFile, { description }) => [
      { background: personFile, layers: [], composite: null },
      garmentFile,
      description || "garment",
      true,
      false,
      28,
      42,
    ],
    extractOutput: (data) => readImageRef(data[0]),
  },
  {
    id: "fashn-vton-1.5",
    name: "FASHN VTON 1.5",
    spaceId: "fashn-ai/fashn-vton-1.5",
    host: "https://fashn-ai-fashn-vton-1-5.hf.space",
    apiPrefix: "/gradio_api",
    endpoint: "try_on",
    supportsCategories: ["tops", "bottoms", "one-pieces"],
    requiresValidAuth: true,
    buildPayload: (personFile, garmentFile, { category, photoType }) => [
      personFile,
      garmentFile,
      category,
      photoType,
      30, // num_timesteps: balanced speed & fabric clarity for ZeroGPU
      1.5, // guidance_scale
      42, // seed
      true, // segmentation_free
    ],
    extractOutput: (data) => readImageRef(data[0]),
  },
  {
    id: "leffa",
    name: "Leffa",
    spaceId: "franciszzj/Leffa",
    host: "https://franciszzj-leffa.hf.space",
    apiPrefix: "/gradio_api",
    endpoint: "leffa_predict_vt",
    supportsCategories: ["tops", "bottoms", "one-pieces"],
    requiresValidAuth: true,
    buildPayload: (personFile, garmentFile, { category }) => {
      const vtGarmentType =
        category === "bottoms"
          ? "lower_body"
          : category === "one-pieces"
            ? "dresses"
            : "upper_body";
      const vtModelType =
        vtGarmentType === "upper_body" ? "viton_hd" : "dress_code";
      return [
        personFile,
        garmentFile,
        false, // ref_acceleration
        28, // step
        2.5, // scale
        42, // seed
        vtModelType,
        vtGarmentType,
        false, // vt_repaint
      ];
    },
    extractOutput: (data) => readImageRef(data[0]),
  },
  {
    id: "ootdiffusion",
    name: "OOTDiffusion",
    spaceId: "levihsu/OOTDiffusion",
    host: "https://levihsu-ootdiffusion.hf.space",
    apiPrefix: "/gradio_api",
    endpoint: "process_dc",
    supportsCategories: ["tops", "bottoms", "one-pieces"],
    buildPayload: (personFile, garmentFile, { category }) => {
      const ootdCategory =
        category === "bottoms"
          ? "Lower-body"
          : category === "one-pieces"
            ? "Dress"
            : "Upper-body";
      return [personFile, garmentFile, ootdCategory, 1, 20, 2, 42];
    },
    extractOutput: (data) => {
      const gallery = data[0];
      if (Array.isArray(gallery) && gallery.length > 0) {
        return readImageRef(gallery[0]);
      }
      return readImageRef(gallery);
    },
  },
];

// Hardcoded host allowlist so server-side requests only contact pinned Spaces
const ALLOWED_ORIGINS = new Set(PROVIDERS.map((p) => p.host));
const HF_WHOAMI_URL = "https://huggingface.co/api/whoami-v2";

type HfAuthStatus = "missing" | "valid" | "invalid" | "unchecked";

interface HfAuthState {
  status: HfAuthStatus;
  fingerprint: string;
  sendAuthHeader: boolean;
  canUseAuthProviders: boolean;
  checkedAt: number;
  expiresAt: number;
}

interface ProviderCooldown {
  code: "QUOTA_LIMIT" | "AUTH_ERROR" | "SERVICE_UNAVAILABLE";
  message: string;
  expiresAt: number;
  quotaResetAt?: number;
  tokenFingerprint: string;
}

let cachedAuthState: HfAuthState | null = null;
const providerCooldowns = new Map<string, ProviderCooldown>();

// Strict server-side single-flight mutex so GPU requests never run in parallel
let gpuQueueTail: Promise<void> = Promise.resolve();
let activeGpuJobs = 0;

function getTokenFingerprint(token: string): string {
  if (!token) return "none";
  return createHash("sha256").update(token).digest("hex").slice(0, 16);
}

async function resolveHfAuthState(parentSignal?: AbortSignal): Promise<HfAuthState> {
  const token = process.env.HF_TOKEN?.trim() ?? "";
  const fingerprint = getTokenFingerprint(token);

  if (cachedAuthState && cachedAuthState.fingerprint !== fingerprint) {
    cachedAuthState = null;
    providerCooldowns.clear();
  }

  const now = Date.now();
  if (cachedAuthState && cachedAuthState.expiresAt > now) {
    return cachedAuthState;
  }

  if (!token) {
    cachedAuthState = {
      status: "missing",
      fingerprint,
      sendAuthHeader: false,
      canUseAuthProviders: false,
      checkedAt: now,
      expiresAt: now + AUTH_CACHE_TTL_MS,
    };
    return cachedAuthState;
  }

  const { signal, cleanup } = combineSignals(parentSignal, AUTH_CHECK_TIMEOUT_MS);
  try {
    const res = await fetch(HF_WHOAMI_URL, {
      method: "GET",
      headers: { Authorization: `Bearer ${token}` },
      redirect: "error",
      signal,
    });
    if (res.ok) {
      cachedAuthState = {
        status: "valid",
        fingerprint,
        sendAuthHeader: true,
        canUseAuthProviders: true,
        checkedAt: now,
        expiresAt: now + AUTH_CACHE_TTL_MS,
      };
      return cachedAuthState;
    }
    if (res.status === 401 || res.status === 403) {
      cachedAuthState = {
        status: "invalid",
        fingerprint,
        sendAuthHeader: false,
        canUseAuthProviders: false,
        checkedAt: now,
        expiresAt: now + AUTH_CACHE_TTL_MS,
      };
      return cachedAuthState;
    }
    cachedAuthState = {
      status: "unchecked",
      fingerprint,
      sendAuthHeader: false,
      canUseAuthProviders: false,
      checkedAt: now,
      expiresAt: now + 30_000,
    };
    return cachedAuthState;
  } catch (err) {
    if (parentSignal?.aborted) {
      throw new VtonError(499, "CANCELLED", "Try-on cancelled.");
    }
    cachedAuthState = {
      status: "unchecked",
      fingerprint,
      sendAuthHeader: false,
      canUseAuthProviders: false,
      checkedAt: now,
      expiresAt: now + 30_000,
    };
    return cachedAuthState;
  } finally {
    cleanup();
  }
}

function getAuthHeaders(host: string, sendAuthHeader: boolean): Record<string, string> {
  if (!ALLOWED_ORIGINS.has(host)) {
    throw new VtonError(500, "SERVICE_UNAVAILABLE", "Try-on provider origin is not allowed.");
  }
  if (!sendAuthHeader) return {};
  const token = process.env.HF_TOKEN?.trim();
  if (!token) return {};
  return { Authorization: `Bearer ${token}` };
}

function getActiveCooldown(
  provider: VtonProviderSpec,
  tokenFingerprint: string,
): ProviderCooldown | null {
  const entry = providerCooldowns.get(provider.id);
  if (!entry) return null;
  if (entry.tokenFingerprint !== tokenFingerprint || Date.now() >= entry.expiresAt) {
    providerCooldowns.delete(provider.id);
    return null;
  }
  return entry;
}

function recordProviderCooldown(
  provider: VtonProviderSpec,
  err: VtonError,
  tokenFingerprint: string,
) {
  const now = Date.now();
  if (err.code === "QUOTA_LIMIT") {
    const requestedMs = err.retryAfterSeconds ? err.retryAfterSeconds * 1000 : MIN_QUOTA_COOLDOWN_MS;
    const cooldownMs = Math.min(Math.max(requestedMs, MIN_QUOTA_COOLDOWN_MS), MAX_QUOTA_COOLDOWN_MS);
    providerCooldowns.set(provider.id, {
      code: "QUOTA_LIMIT",
      message: err.message,
      expiresAt: now + cooldownMs,
      quotaResetAt: now + requestedMs,
      tokenFingerprint,
    });
    return;
  }

  if (err.code === "AUTH_ERROR") {
    providerCooldowns.set(provider.id, {
      code: "AUTH_ERROR",
      message: err.message,
      expiresAt: now + AUTH_ERROR_COOLDOWN_MS,
      tokenFingerprint,
    });
    return;
  }

  if (err.code === "SERVICE_UNAVAILABLE" && provider.requiresValidAuth) {
    providerCooldowns.set(provider.id, {
      code: "SERVICE_UNAVAILABLE",
      message: err.message,
      expiresAt: now + OPTIONAL_FALLBACK_ERROR_COOLDOWN_MS,
      tokenFingerprint,
    });
  }
}

async function enqueueGpuTask<T>(
  fn: () => Promise<T>,
  onProgress?: (event: TryOnProgressEvent) => void,
  signal?: AbortSignal,
): Promise<T> {
  if (signal?.aborted) {
    throw new VtonError(499, "CANCELLED", "Try-on cancelled.");
  }
  if (activeGpuJobs > 0) {
    onProgress?.({
      message: "Waiting for the current try-on to finish so GPU requests run one at a time...",
    });
  }

  const prev = gpuQueueTail;
  let release!: () => void;
  gpuQueueTail = new Promise<void>((resolve) => {
    release = resolve;
  });

  await prev;
  if (signal?.aborted) {
    release();
    throw new VtonError(499, "CANCELLED", "Try-on cancelled.");
  }

  activeGpuJobs += 1;
  try {
    return await fn();
  } finally {
    activeGpuJobs = Math.max(0, activeGpuJobs - 1);
    release();
  }
}

function combineSignals(parent: AbortSignal | undefined, timeoutMs: number): {
  signal: AbortSignal;
  cleanup: () => void;
  didTimeout: () => boolean;
} {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  const onParentAbort = () => controller.abort();
  if (parent) {
    if (parent.aborted) {
      controller.abort();
    } else {
      parent.addEventListener("abort", onParentAbort, { once: true });
    }
  }

  return {
    signal: controller.signal,
    didTimeout: () => timedOut,
    cleanup: () => {
      clearTimeout(timer);
      parent?.removeEventListener("abort", onParentAbort);
    },
  };
}

function mimeToExt(mimeType: string): string {
  if (mimeType === "image/png") return "png";
  if (mimeType === "image/webp") return "webp";
  return "jpg";
}

function parseWaitSeconds(text: string): number | undefined {
  const hmsMatch = /(\d+):(\d{2}):(\d{2})/.exec(text);
  if (hmsMatch) {
    const hms = Number(hmsMatch[1]) * 3600 + Number(hmsMatch[2]) * 60 + Number(hmsMatch[3]);
    if (hms > 0 && hms <= 86400) return hms;
  }
  const hrMatch = /(\d+)\s*(?:h|hr|hour)/i.exec(text);
  const minMatch = /(\d+)\s*(?:m|min|minute)/i.exec(text);
  const secMatch = /(\d+)\s*(?:s|sec|second)/i.exec(text);
  let total = 0;
  if (hrMatch) total += Number(hrMatch[1]) * 3600;
  if (minMatch) total += Number(minMatch[1]) * 60;
  if (secMatch) total += Number(secMatch[1]);
  if (total > 0 && total <= 86400) return total;
  return undefined;
}

function formatWaitDuration(seconds: number): string {
  if (seconds < 60) return `${Math.max(1, Math.round(seconds))} seconds`;
  if (seconds < 3600) {
    const mins = Math.ceil(seconds / 60);
    return `${mins} ${mins === 1 ? "minute" : "minutes"}`;
  }
  const hours = Math.round(seconds / 3600);
  return `about ${hours} ${hours === 1 ? "hour" : "hours"}`;
}

function classifyProviderError(provider: VtonProviderSpec, rawMessage: string, status?: number): VtonError {
  const cleaned = rawMessage.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
  if (
    status === 429 ||
    /exceeded your (?:free )?(?:pro )?GPU quota|ZeroGPU quota|rate limit|too many requests|Sign in to Hugging Face|unlogged user is running out/i.test(
      cleaned,
    )
  ) {
    return new VtonError(
      429,
      "QUOTA_LIMIT",
      `${provider.name} reached its ZeroGPU quota limit.`,
      parseWaitSeconds(cleaned),
    );
  }
  if (
    status === 401 ||
    status === 403 ||
    /invalid username or password|invalid token|unauthorized|forbidden|authentication/i.test(cleaned)
  ) {
    return new VtonError(
      401,
      "AUTH_ERROR",
      `${provider.name} rejected the authentication token.`,
    );
  }
  if (status === 402) {
    return new VtonError(
      429,
      "QUOTA_LIMIT",
      `${provider.name} reached its free account quota.`,
    );
  }
  if (
    status === 502 ||
    status === 503 ||
    status === 504 ||
    /sleep|paused|building|runtime error|space is currently|overloaded|queue is full|connection/i.test(
      cleaned,
    )
  ) {
    return new VtonError(
      503,
      "SERVICE_UNAVAILABLE",
      `${provider.name} is temporarily busy or waking up.`,
    );
  }
  return new VtonError(
    502,
    "SERVICE_UNAVAILABLE",
    `${provider.name} could not complete this render.`,
  );
}

async function uploadToSpace(
  provider: VtonProviderSpec,
  image: ParsedImage,
  baseName: string,
  sendAuthHeader: boolean,
  parentSignal?: AbortSignal,
): Promise<GradioFileData> {
  const ext = mimeToExt(image.mimeType);
  const fileName = `${baseName}.${ext}`;
  const buffer = Buffer.from(image.data, "base64");
  const formData = new FormData();
  formData.append("files", new Blob([buffer], { type: image.mimeType }), fileName);

  const uploadUrl = `${provider.host}${provider.apiPrefix}/upload`;
  const { signal, cleanup, didTimeout } = combineSignals(parentSignal, UPLOAD_TIMEOUT_MS);
  try {
    const res = await fetch(uploadUrl, {
      method: "POST",
      headers: getAuthHeaders(provider.host, sendAuthHeader),
      body: formData,
      redirect: "error",
      signal,
    });
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw classifyProviderError(provider, body, res.status);
    }
    const uploaded = (await res.json()) as unknown;
    if (!Array.isArray(uploaded) || typeof uploaded[0] !== "string" || !uploaded[0].trim()) {
      throw new VtonError(502, "SERVICE_UNAVAILABLE", `${provider.name} returned an invalid upload handle.`);
    }
    return {
      path: uploaded[0],
      orig_name: fileName,
      mime_type: image.mimeType,
      meta: { _type: "gradio.FileData" },
    };
  } catch (err) {
    if (err instanceof VtonError) throw err;
    if (parentSignal?.aborted) {
      throw new VtonError(499, "CANCELLED", "Try-on cancelled.");
    }
    if (didTimeout()) {
      throw new VtonError(504, "QUEUE_TIMEOUT", `Uploading to ${provider.name} timed out.`);
    }
    throw classifyProviderError(provider, err instanceof Error ? err.message : String(err));
  } finally {
    cleanup();
  }
}

async function startGradioCall(
  provider: VtonProviderSpec,
  data: unknown[],
  sendAuthHeader: boolean,
  parentSignal?: AbortSignal,
): Promise<string> {
  const callUrl = `${provider.host}${provider.apiPrefix}/call/${provider.endpoint}`;
  const { signal, cleanup, didTimeout } = combineSignals(parentSignal, CALL_TIMEOUT_MS);
  try {
    const res = await fetch(callUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...getAuthHeaders(provider.host, sendAuthHeader),
      },
      body: JSON.stringify({ data }),
      redirect: "error",
      signal,
    });
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw classifyProviderError(provider, body, res.status);
    }
    const json = (await res.json()) as { event_id?: unknown };
    if (typeof json.event_id !== "string" || !/^[A-Za-z0-9_-]{4,128}$/.test(json.event_id)) {
      throw new VtonError(502, "SERVICE_UNAVAILABLE", `${provider.name} did not return a job ID.`);
    }
    return json.event_id;
  } catch (err) {
    if (err instanceof VtonError) throw err;
    if (parentSignal?.aborted) {
      throw new VtonError(499, "CANCELLED", "Try-on cancelled.");
    }
    if (didTimeout()) {
      throw new VtonError(504, "QUEUE_TIMEOUT", `${provider.name} did not accept the request in time.`);
    }
    throw classifyProviderError(provider, err instanceof Error ? err.message : String(err));
  } finally {
    cleanup();
  }
}

async function readGradioSse(
  provider: VtonProviderSpec,
  eventId: string,
  sendAuthHeader: boolean,
  onHeartbeat: () => void,
  parentSignal?: AbortSignal,
): Promise<unknown[]> {
  const streamUrl = `${provider.host}${provider.apiPrefix}/call/${provider.endpoint}/${encodeURIComponent(eventId)}`;
  const { signal, cleanup, didTimeout } = combineSignals(parentSignal, STREAM_TIMEOUT_MS);
  try {
    const res = await fetch(streamUrl, {
      method: "GET",
      headers: {
        Accept: "text/event-stream",
        ...getAuthHeaders(provider.host, sendAuthHeader),
      },
      redirect: "error",
      signal,
    });
    if (!res.ok || !res.body) {
      const body = await res.text().catch(() => "");
      throw classifyProviderError(provider, body, res.status);
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let currentEvent = "";
    let dataLines: string[] = [];

    const flushBlock = (): unknown[] | null => {
      if (!currentEvent && dataLines.length === 0) return null;
      const eventName = currentEvent.trim();
      const rawData = dataLines.join("\n").trim();
      currentEvent = "";
      dataLines = [];

      if (eventName === "heartbeat") {
        onHeartbeat();
        return null;
      }
      if (eventName === "generating") {
        onHeartbeat();
        return null;
      }
      if (eventName === "error") {
        let message = rawData;
        try {
          const parsed = JSON.parse(rawData) as unknown;
          if (typeof parsed === "string") {
            message = parsed;
          } else if (parsed && typeof parsed === "object") {
            const rec = parsed as Record<string, unknown>;
            if (typeof rec.message === "string") message = rec.message;
            else if (typeof rec.error === "string") message = rec.error;
          }
        } catch {
          // Keep raw string
        }
        throw classifyProviderError(provider, message || "Upstream inference failed.");
      }
      if (eventName === "complete") {
        let parsed: unknown;
        try {
          parsed = JSON.parse(rawData);
        } catch {
          throw new VtonError(502, "SERVICE_UNAVAILABLE", `${provider.name} returned unreadable output.`);
        }
        if (Array.isArray(parsed)) return parsed;
        throw new VtonError(502, "SERVICE_UNAVAILABLE", `${provider.name} returned an empty result.`);
      }
      return null;
    };

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      let newlineIdx = buffer.indexOf("\n");
      while (newlineIdx !== -1) {
        const line = buffer.slice(0, newlineIdx).replace(/\r$/, "");
        buffer = buffer.slice(newlineIdx + 1);
        if (line === "") {
          const completed = flushBlock();
          if (completed) {
            reader.cancel().catch(() => {});
            return completed;
          }
        } else if (line.startsWith("event:")) {
          currentEvent = line.slice(6);
        } else if (line.startsWith("data:")) {
          dataLines.push(line.slice(5).trimStart());
        }
        newlineIdx = buffer.indexOf("\n");
      }
    }

    const trailing = flushBlock();
    if (trailing) return trailing;

    throw new VtonError(502, "SERVICE_UNAVAILABLE", `${provider.name} ended the session before returning an image.`);
  } catch (err) {
    if (err instanceof VtonError) throw err;
    if (parentSignal?.aborted) {
      throw new VtonError(499, "CANCELLED", "Try-on cancelled.");
    }
    if (didTimeout()) {
      throw new VtonError(
        504,
        "QUEUE_TIMEOUT",
        `${provider.name} took too long in the free GPU queue.`,
      );
    }
    throw classifyProviderError(provider, err instanceof Error ? err.message : String(err));
  } finally {
    cleanup();
  }
}

function resolveSafeOutputUrl(
  provider: VtonProviderSpec,
  ref: { url?: string; path?: string },
): string {
  let candidate: string;
  if (ref.url) {
    candidate = ref.url;
  } else if (ref.path) {
    candidate = `${provider.host}${provider.apiPrefix}/file=${ref.path.replace(/^\/+/, "/")}`;
  } else {
    throw new VtonError(502, "SERVICE_UNAVAILABLE", `${provider.name} omitted the output image path.`);
  }

  let parsed: URL;
  try {
    parsed = new URL(candidate, provider.host);
  } catch {
    throw new VtonError(502, "SERVICE_UNAVAILABLE", `${provider.name} returned a malformed image URL.`);
  }

  // Strictly enforce HTTPS and exact same pinned Hugging Face Space origin
  if (parsed.protocol !== "https:" || parsed.origin !== provider.host || !ALLOWED_ORIGINS.has(parsed.origin)) {
    throw new VtonError(502, "SERVICE_UNAVAILABLE", `Blocked unexpected image host from ${provider.name}.`);
  }

  return parsed.toString();
}

async function downloadSafeImage(
  provider: VtonProviderSpec,
  safeUrl: string,
  sendAuthHeader: boolean,
  parentSignal?: AbortSignal,
): Promise<ParsedImage> {
  const { signal, cleanup, didTimeout } = combineSignals(parentSignal, DOWNLOAD_TIMEOUT_MS);
  try {
    const res = await fetch(safeUrl, {
      method: "GET",
      headers: getAuthHeaders(provider.host, sendAuthHeader),
      redirect: "error",
      signal,
    });
    if (!res.ok || !res.body) {
      throw classifyProviderError(provider, "Failed to fetch generated image.", res.status);
    }
    const rawMime = (res.headers.get("content-type") ?? "image/png").split(";")[0].trim().toLowerCase();
    const mimeType =
      rawMime === "image/jpeg" || rawMime === "image/png" || rawMime === "image/webp"
        ? rawMime
        : rawMime.startsWith("image/")
          ? "image/png"
          : null;
    if (!mimeType) {
      throw new VtonError(502, "SERVICE_UNAVAILABLE", `${provider.name} returned a non-image output.`);
    }

    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > MAX_OUTPUT_BYTES) {
        reader.cancel().catch(() => {});
        throw new VtonError(502, "SERVICE_UNAVAILABLE", `${provider.name} output exceeded the 12 MB limit.`);
      }
      chunks.push(value);
    }
    if (total === 0) {
      throw new VtonError(502, "SERVICE_UNAVAILABLE", `${provider.name} returned an empty image.`);
    }
    const merged = Buffer.concat(chunks);
    return { mimeType, data: merged.toString("base64") };
  } catch (err) {
    if (err instanceof VtonError) throw err;
    if (parentSignal?.aborted) {
      throw new VtonError(499, "CANCELLED", "Try-on cancelled.");
    }
    if (didTimeout()) {
      throw new VtonError(504, "QUEUE_TIMEOUT", `Downloading result from ${provider.name} timed out.`);
    }
    throw classifyProviderError(provider, err instanceof Error ? err.message : String(err));
  } finally {
    cleanup();
  }
}

export function normalizeCategory(input: unknown): VtonCategory {
  if (input === "bottoms" || input === "one-pieces" || input === "tops") {
    return input;
  }
  return "tops";
}

export function normalizePhotoType(input: unknown): VtonPhotoType {
  return input === "model" ? "model" : "flat-lay";
}

export interface TryOnProgressEvent {
  message: string;
  provider?: string;
}

export interface OpenSourceTryOnResult {
  image: ParsedImage;
  dataUrl: string;
  modelName: string;
  spaceId: string;
}

async function runSingleProvider(
  provider: VtonProviderSpec,
  personImage: ParsedImage,
  garmentImage: ParsedImage,
  opts: {
    category: VtonCategory;
    photoType: VtonPhotoType;
    description: string;
  },
  sendAuthHeader: boolean,
  onProgress?: (event: TryOnProgressEvent) => void,
  signal?: AbortSignal,
): Promise<OpenSourceTryOnResult> {
  onProgress?.({
    provider: provider.name,
    message: `Uploading photos to ${provider.name} (free open-source GPU)...`,
  });

  // Upload sequentially to keep request pressure low on public Spaces
  const personFile = await uploadToSpace(provider, personImage, "person", sendAuthHeader, signal);
  const garmentFile = await uploadToSpace(provider, garmentImage, "garment", sendAuthHeader, signal);

  onProgress?.({
    provider: provider.name,
    message: `Queued on ${provider.name}. Generating virtual try-on...`,
  });

  const payload = provider.buildPayload(personFile, garmentFile, opts);
  const eventId = await startGradioCall(provider, payload, sendAuthHeader, signal);

  let tick = 0;
  const rawResult = await readGradioSse(
    provider,
    eventId,
    sendAuthHeader,
    () => {
      tick++;
      if (tick === 2) {
        onProgress?.({
          provider: provider.name,
          message: `Still rendering on ${provider.name} — free shared GPUs usually take 15–40 seconds...`,
        });
      }
    },
    signal,
  );

  const imageRef = provider.extractOutput(rawResult);
  if (!imageRef) {
    throw new VtonError(
      502,
      "SERVICE_UNAVAILABLE",
      `${provider.name} finished without producing a try-on image.`,
    );
  }

  onProgress?.({
    provider: provider.name,
    message: `Fetching fitted result from ${provider.name}...`,
  });

  const safeUrl = resolveSafeOutputUrl(provider, imageRef);
  const downloaded = await downloadSafeImage(provider, safeUrl, sendAuthHeader, signal);

  return {
    image: downloaded,
    dataUrl: `data:${downloaded.mimeType};base64,${downloaded.data}`,
    modelName: provider.name,
    spaceId: provider.spaceId,
  };
}

function summarizeFailures(
  failures: Array<{ name: string; error: VtonError }>,
  skippedAuthFallbacks: string[],
  authState: HfAuthState,
  category: VtonCategory,
): VtonError {
  const hasQuota = failures.some((f) => f.error.code === "QUOTA_LIMIT");
  const hasTimeout = failures.some((f) => f.error.code === "QUEUE_TIMEOUT");
  const minWait = failures
    .map((f) => f.error.retryAfterSeconds)
    .filter((v): v is number => typeof v === "number" && v > 0)
    .sort((a, b) => a - b)[0];

  const tried = Array.from(new Set(failures.map((f) => f.name))).join(", ");
  const waitPhrase = minWait ? formatWaitDuration(minWait) : "a few minutes";

  if (hasQuota) {
    if (authState.status === "valid") {
      return new VtonError(
        429,
        "QUOTA_LIMIT",
        `Your ZeroGPU quota on ${tried || "the free try-on GPUs"} is temporarily exhausted. Please retry in ${waitPhrase}.`,
        minWait,
      );
    }
    if (authState.status === "invalid") {
      return new VtonError(
        429,
        "QUOTA_LIMIT",
        `Shared ZeroGPU quota reached on ${tried || "the try-on GPUs"}. Your HF_TOKEN secret was rejected by Hugging Face (401), so requests ran without personal authentication. Retry in ${waitPhrase} or update HF_TOKEN in Settings > Secrets with a valid Read token.`,
        minWait,
      );
    }
    return new VtonError(
      429,
      "QUOTA_LIMIT",
      `ZeroGPU shared quota reached on ${tried || "the free try-on GPUs"}. Please retry in ${waitPhrase}, or add a valid Hugging Face Read token (HF_TOKEN) in Settings > Secrets for personal ZeroGPU quota.`,
      minWait,
    );
  }

  if (category !== "tops" && skippedAuthFallbacks.length > 0 && failures.length === 0) {
    const authReason =
      authState.status === "invalid"
        ? "Your HF_TOKEN secret was rejected by Hugging Face (401)."
        : "Optional full-body fallback models require a valid HF_TOKEN secret.";
    return new VtonError(
      401,
      "AUTH_ERROR",
      `${authReason} Add a valid Hugging Face Read token in Settings > Secrets to try bottoms and full-length dresses, or choose a top/outerwear garment to run IDM-VTON directly.`,
    );
  }

  if (hasTimeout) {
    return new VtonError(
      504,
      "QUEUE_TIMEOUT",
      `The free public try-on queue (${tried}) timed out while waiting for a GPU. Please try again in a moment.`,
    );
  }

  const fallbackNote =
    authState.status === "invalid" && skippedAuthFallbacks.length > 0
      ? ` (${skippedAuthFallbacks.join(" and ")} were skipped because HF_TOKEN failed authentication.)`
      : "";

  return new VtonError(
    503,
    "SERVICE_UNAVAILABLE",
    `Free hosted open-source try-on services (${tried || "IDM-VTON"}) are temporarily unavailable or restarting. Please try again shortly.${fallbackNote}`,
  );
}

async function runTryOnSequentialCore(
  personImage: ParsedImage,
  garmentImage: ParsedImage,
  opts: {
    category: VtonCategory;
    photoType: VtonPhotoType;
    description: string;
  },
  onProgress?: (event: TryOnProgressEvent) => void,
  signal?: AbortSignal,
): Promise<OpenSourceTryOnResult> {
  const authState = await resolveHfAuthState(signal);
  const eligible = PROVIDERS.filter((p) =>
    p.supportsCategories.includes(opts.category),
  );

  const failures: Array<{ name: string; error: VtonError }> = [];
  const skippedAuthFallbacks: string[] = [];

  for (let i = 0; i < eligible.length; i++) {
    if (signal?.aborted) {
      throw new VtonError(499, "CANCELLED", "Try-on cancelled.");
    }
    const provider = eligible[i];

    // Optional fallbacks (FASHN VTON 1.5, Leffa) only run when HF authentication works
    if (provider.requiresValidAuth && !authState.canUseAuthProviders) {
      skippedAuthFallbacks.push(provider.name);
      continue;
    }

    // Avoid repeatedly calling models that already returned auth or quota errors
    const cooldown = getActiveCooldown(provider, authState.fingerprint);
    if (cooldown) {
      const remainingSec = cooldown.quotaResetAt
        ? Math.max(1, Math.ceil((cooldown.quotaResetAt - Date.now()) / 1000))
        : Math.max(1, Math.ceil((cooldown.expiresAt - Date.now()) / 1000));
      failures.push({
        name: provider.name,
        error: new VtonError(
          cooldown.code === "QUOTA_LIMIT" ? 429 : cooldown.code === "AUTH_ERROR" ? 401 : 503,
          cooldown.code,
          cooldown.message,
          cooldown.code === "QUOTA_LIMIT" ? remainingSec : undefined,
        ),
      });
      continue;
    }

    try {
      return await runSingleProvider(
        provider,
        personImage,
        garmentImage,
        opts,
        authState.sendAuthHeader,
        onProgress,
        signal,
      );
    } catch (err) {
      if (signal?.aborted || (err instanceof VtonError && err.code === "CANCELLED")) {
        throw new VtonError(499, "CANCELLED", "Try-on cancelled.");
      }
      const vtonErr =
        err instanceof VtonError
          ? err
          : classifyProviderError(provider, err instanceof Error ? err.message : String(err));

      recordProviderCooldown(provider, vtonErr, authState.fingerprint);
      failures.push({ name: provider.name, error: vtonErr });

      // Find the next actually callable provider before reporting switch
      const nextCallable = eligible.slice(i + 1).find((candidate) => {
        if (candidate.requiresValidAuth && !authState.canUseAuthProviders) return false;
        return !getActiveCooldown(candidate, authState.fingerprint);
      });
      if (nextCallable) {
        const reason =
          vtonErr.code === "QUOTA_LIMIT"
            ? "reached its ZeroGPU quota limit"
            : vtonErr.code === "AUTH_ERROR"
              ? "requires working authentication"
              : vtonErr.code === "QUEUE_TIMEOUT"
                ? "queue is busy"
                : "is temporarily unavailable";
        onProgress?.({
          provider: nextCallable.name,
          message: `${provider.name} ${reason} — switching to ${nextCallable.name}...`,
        });
      }
    }
  }

  throw summarizeFailures(failures, skippedAuthFallbacks, authState, opts.category);
}

/**
 * Generates a single-garment virtual try-on using genuinely free hosted
 * open-source Hugging Face Spaces. Prioritizes IDM-VTON, runs strictly one GPU
 * request at a time via a server queue, skips FASHN/Leffa unless HF auth
 * verifies, caches quota/auth cooldowns, and never fakes a result.
 */
export async function generateOpenSourceTryOn(
  personImage: ParsedImage,
  garmentImage: ParsedImage,
  opts: {
    category: VtonCategory;
    photoType: VtonPhotoType;
    description: string;
  },
  onProgress?: (event: TryOnProgressEvent) => void,
  signal?: AbortSignal,
): Promise<OpenSourceTryOnResult> {
  return enqueueGpuTask(
    () => runTryOnSequentialCore(personImage, garmentImage, opts, onProgress, signal),
    onProgress,
    signal,
  );
}

export interface MixGarmentLayer {
  image: ParsedImage;
  garmentType: string;
  label: string;
  category: VtonCategory;
  photoType: VtonPhotoType;
}

function layerOrder(garmentType: string, category: VtonCategory): number {
  if (category === "one-pieces") return 1;
  if (category === "bottoms") return 2;
  if (garmentType === "Outerwear" || garmentType === "Suiting") return 4;
  return 3;
}

/**
 * Applies 2–3 saved garments sequentially in natural dressing order (base dress
 * or bottoms, then top/knitwear, then outerwear) through the serialized GPU queue.
 */
export async function generateOpenSourceMixTryOn(
  personImage: ParsedImage,
  layers: MixGarmentLayer[],
  onProgress?: (event: TryOnProgressEvent) => void,
  signal?: AbortSignal,
): Promise<OpenSourceTryOnResult> {
  return enqueueGpuTask(async () => {
    const ordered = [...layers].sort(
      (a, b) => layerOrder(a.garmentType, a.category) - layerOrder(b.garmentType, b.category),
    );

    let currentPerson = personImage;
    let lastResult: OpenSourceTryOnResult | null = null;
    const usedModels = new Set<string>();

    for (let i = 0; i < ordered.length; i++) {
      const layer = ordered[i];
      const stepPrefix = `Layer ${i + 1} of ${ordered.length} (${layer.label}): `;
      lastResult = await runTryOnSequentialCore(
        currentPerson,
        layer.image,
        {
          category: layer.category,
          photoType: layer.photoType,
          description: layer.label,
        },
        (event) =>
          onProgress?.({
            provider: event.provider,
            message: `${stepPrefix}${event.message}`,
          }),
        signal,
      );
      currentPerson = lastResult.image;
      usedModels.add(lastResult.modelName);
    }

    if (!lastResult) {
      throw new VtonError(400, "INVALID_IMAGE", "No saved garments were supplied.");
    }

    return {
      ...lastResult,
      modelName: Array.from(usedModels).join(" + "),
    };
  }, onProgress, signal);
}
