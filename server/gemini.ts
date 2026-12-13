import { GoogleGenAI, ThinkingLevel, Type } from "@google/genai";

// Free vision/text models used strictly for photo checks, garment tagging,
// clothing-only styling feedback, head-contour fallback, and Mix It pairings.
export const VISION_MODEL = "gemini-3.8-flash";
const FAST_VISION_CHAIN = [
  "gemini-3.5-flash-lite",
  "gemini-4-hydrogen",
  "gemini-3.8-flash",
] as const;
const CRITIQUE_VISION_CHAIN = [
  "gemini-3.8-flash",
  "gemini-3.5-flash-lite",
  "gemini-4-hydrogen",
] as const;

const ALLOWED_MIME_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const MAX_IMAGE_BYTES = 12 * 1024 * 1024; // 12 MB per decoded image

const ALLOWED_CATEGORIES = [
  "Top",
  "Bottom",
  "Dress",
  "Outerwear",
  "Knitwear",
  "Jumpsuit",
  "Skirt",
  "Suiting",
  "Set",
  "Other",
] as const;

export interface ParsedImage {
  mimeType: string;
  data: string;
}

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function getClient(timeoutMs = 18_000): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === "MY_GEMINI_API_KEY") {
    throw new ApiError(
      503,
      "The styling assistant API key is not configured on the server. Add GEMINI_API_KEY in Settings > Secrets.",
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      timeout: timeoutMs,
      headers: {
        "User-Agent": "aistudio-build",
      },
    },
  });
}

export function parseDataUrl(input: unknown, fieldName: string): ParsedImage {
  if (typeof input !== "string" || !input.startsWith("data:")) {
    throw new ApiError(400, `Missing or invalid ${fieldName} image.`);
  }
  const match = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=\s]+)$/.exec(input);
  if (!match) {
    throw new ApiError(
      400,
      `${fieldName} must be a JPEG, PNG, or WebP image.`,
    );
  }
  const mimeType = match[1];
  const base64Data = match[2].replace(/\s+/g, "");
  if (!ALLOWED_MIME_TYPES.has(mimeType)) {
    throw new ApiError(400, `Unsupported image format for ${fieldName}.`);
  }
  const estimatedBytes = Math.floor((base64Data.length * 3) / 4);
  if (estimatedBytes === 0 || estimatedBytes > MAX_IMAGE_BYTES) {
    throw new ApiError(
      400,
      `${fieldName} must be between 1 KB and 12 MB.`,
    );
  }
  return { mimeType, data: base64Data };
}

export function sanitizeShortText(input: unknown, fallback: string, maxLength = 80): string {
  if (typeof input !== "string") return fallback;
  const cleaned = input.replace(/[\r\n\t]+/g, " ").trim().slice(0, maxLength);
  return cleaned || fallback;
}

function isRetryableVisionError(error: unknown): boolean {
  const status = getUpstreamStatus(error);
  if (status === 429 || status === 500 || status === 502 || status === 503 || status === 504) {
    return true;
  }
  const msg = error instanceof Error ? error.message : String(error);
  return /DEADLINE_EXCEEDED|UNAVAILABLE|RESOURCE_EXHAUSTED|high demand|timeout|abort/i.test(msg);
}

async function generateVisionWithFallback(
  models: readonly string[],
  contents: Parameters<GoogleGenAI["models"]["generateContent"]>[0]["contents"],
  config: NonNullable<Parameters<GoogleGenAI["models"]["generateContent"]>[0]["config"]>,
  timeoutMs = 15_000,
) {
  const ai = getClient(timeoutMs);
  let lastError: unknown;
  for (let i = 0; i < models.length; i++) {
    const model = models[i];
    try {
      return await ai.models.generateContent({
        model,
        contents,
        config: {
          ...config,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      });
    } catch (error) {
      lastError = error;
      if (!isRetryableVisionError(error) || i === models.length - 1) {
        throw error;
      }
    }
  }
  throw lastError;
}

function getUpstreamStatus(error: unknown): number | undefined {
  if (error instanceof ApiError) return error.status;
  if (typeof error === "object" && error !== null) {
    const record = error as Record<string, unknown>;
    if (typeof record.status === "number") return record.status;
    if (typeof record.code === "number") return record.code;
  }
  return undefined;
}

export function toHttpError(error: unknown, contextModel?: string): ApiError {
  if (error instanceof ApiError) return error;
  const rawMessage = error instanceof Error ? error.message : String(error);
  const status = getUpstreamStatus(error);

  if (
    status === 403 ||
    /PERMISSION_DENIED|API_KEY_INVALID|API key not valid/i.test(rawMessage)
  ) {
    return new ApiError(
      403,
      "The server API key is invalid or lacks access for styling checks. Please verify GEMINI_API_KEY in Settings > Secrets.",
    );
  }
  if (status === 429 || /RESOURCE_EXHAUSTED|quota|rate limit/i.test(rawMessage)) {
    return new ApiError(
      429,
      "The styling analysis rate limit was temporarily reached. Please wait a moment and try again.",
    );
  }
  if (status === 404 || /NOT_FOUND|not found|not supported/i.test(rawMessage)) {
    return new ApiError(
      404,
      `The styling model (${contextModel ?? VISION_MODEL}) is currently unavailable. Please try again later.`,
    );
  }
  if (status === 400 || /INVALID_ARGUMENT/i.test(rawMessage)) {
    return new ApiError(
      400,
      "The image could not be processed. Try uploading a clear JPEG, PNG, or WebP photo.",
    );
  }
  if (status === 504 || /DEADLINE_EXCEEDED|timeout|abort/i.test(rawMessage)) {
    return new ApiError(
      504,
      "The analysis service took too long to respond. Please try again in a moment.",
    );
  }
  return new ApiError(
    502,
    "The styling service could not finish this request. Please try again in a moment.",
  );
}

function parseJsonResponse<T>(text: string | undefined, fallbackMessage: string): T {
  const cleaned = (text ?? "")
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/, "");
  if (!cleaned) {
    throw new ApiError(502, fallbackMessage);
  }
  try {
    return JSON.parse(cleaned) as T;
  } catch {
    throw new ApiError(502, fallbackMessage);
  }
}

export async function checkUserPhoto(image: ParsedImage) {
  const response = await generateVisionWithFallback(
    FAST_VISION_CHAIN,
    {
      parts: [
        { inlineData: { mimeType: image.mimeType, data: image.data } },
        {
          text: "Inspect this uploaded photo for a virtual clothing try-on. Evaluate strictly four technical criteria: (1) singlePerson: exactly one real person is in the frame (no second person, crowd, or reflection showing someone else). (2) appearsAdult: the person clearly appears to be an adult (18+ years old; fail if minor, child, baby, mannequin, cartoon, or statue). (3) fullBodyVisible: the entire person from top of head through shoes/feet is visible inside the frame without cropping knees, ankles, feet, or top of head. (4) clearQuality: the photo is sharp enough, evenly lit, and unobstructed (not overly dark, severely blurry, heavily filtered, or blocked by a phone/object covering the torso or face). If any criterion fails, give exact, concrete, polite instructions in `fixes` explaining what the user should change when retaking or picking another photo. Never judge or comment on physical attractiveness, body shape, weight, or appearance.",
        },
      ],
    },
    {
      responseMimeType: "application/json",
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          singlePerson: { type: Type.BOOLEAN },
          appearsAdult: { type: Type.BOOLEAN },
          fullBodyVisible: { type: Type.BOOLEAN },
          clearQuality: { type: Type.BOOLEAN },
          summary: {
            type: Type.STRING,
            description: "One concise factual sentence summarizing framing and clarity.",
          },
          fixes: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description: "Specific actionable fixes if any check failed; empty array if all pass.",
          },
        },
        required: [
          "singlePerson",
          "appearsAdult",
          "fullBodyVisible",
          "clearQuality",
          "summary",
          "fixes",
        ],
      },
    },
  );

  const parsed = parseJsonResponse<{
    singlePerson: boolean;
    appearsAdult: boolean;
    fullBodyVisible: boolean;
    clearQuality: boolean;
    summary: string;
    fixes: string[];
  }>(response.text, "Could not inspect your photo. Please try again.");

  const checks = {
    singlePerson: Boolean(parsed.singlePerson),
    appearsAdult: Boolean(parsed.appearsAdult),
    fullBodyVisible: Boolean(parsed.fullBodyVisible),
    clearQuality: Boolean(parsed.clearQuality),
  };

  const approved =
    checks.singlePerson &&
    checks.appearsAdult &&
    checks.fullBodyVisible &&
    checks.clearQuality;

  const fixes = Array.isArray(parsed.fixes)
    ? parsed.fixes.map((item) => String(item).trim()).filter(Boolean).slice(0, 5)
    : [];

  if (!approved && fixes.length === 0) {
    if (!checks.singlePerson) {
      fixes.push("Use a photo showing only one person in the frame.");
    }
    if (!checks.appearsAdult) {
      fixes.push("Virtual try-on is only available for photos clearly showing an adult.");
    }
    if (!checks.fullBodyVisible) {
      fixes.push("Step back so your full body from the top of your head to your feet is visible.");
    }
    if (!checks.clearQuality) {
      fixes.push("Retake in brighter, even light and hold the camera steady so the image is sharp.");
    }
  }

  return {
    approved,
    checks,
    summary:
      typeof parsed.summary === "string" && parsed.summary.trim()
        ? parsed.summary.trim()
        : approved
          ? "Photo is clear, well-framed head to toe, and ready for try-on."
          : "Adjust your photo before running a try-on.",
    fixes: approved ? [] : fixes,
  };
}

export async function critiqueTryOnOutfit(resultImage: ParsedImage, occasion: string) {
  const safeOccasion = sanitizeShortText(occasion, "Everyday", 60);
  const response = await generateVisionWithFallback(
    CRITIQUE_VISION_CHAIN,
    {
      parts: [
        { inlineData: { mimeType: resultImage.mimeType, data: resultImage.data } },
        {
          text: `Review the outfit in this image for the occasion: "${safeOccasion}". Return strict JSON with vibe_tag, what_works, and tip. Remember: evaluate ONLY the clothing items, colors, drape, proportions, print, layering, and occasion suitability. Never comment on the person's body, face, hair, skin tone, age, weight, or physical appearance.`,
        },
      ],
    },
    {
      systemInstruction:
        "You are a concise, editorial wardrobe stylist. You judge strictly the clothes — never the person's body, shape, size, face, skin tone, hair, or attractiveness. Return crisp, warm, grounded observations without clichés or buzzwords. vibe_tag must be 2 to 4 words in sentence case without hashtags or emojis. what_works must be 1 to 2 concise sentences focused only on the garment's cut, fabric, palette, print, or fit for the occasion. tip must be 1 specific, practical styling suggestion involving footwear, layering, accessories, tucking, or color pairing.",
      responseMimeType: "application/json",
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          vibe_tag: {
            type: Type.STRING,
            description: "2 to 4 word style summary in sentence case, no hashtags or emojis.",
          },
          what_works: {
            type: Type.STRING,
            description: "1 to 2 sentences judging strictly the clothes for the occasion.",
          },
          tip: {
            type: Type.STRING,
            description: "1 concise, actionable clothing or accessory styling tip.",
          },
        },
        required: ["vibe_tag", "what_works", "tip"],
      },
    },
  );

  const parsed = parseJsonResponse<{
    vibe_tag: string;
    what_works: string;
    tip: string;
  }>(response.text, "Could not generate styling notes for this look.");

  return {
    vibe_tag: sanitizeShortText(parsed.vibe_tag, "Tailored everyday ease", 48).replace(/^#/, ""),
    what_works: sanitizeShortText(
      parsed.what_works,
      "The garment silhouette and palette read cohesively for the occasion.",
      280,
    ),
    tip: sanitizeShortText(
      parsed.tip,
      "Pair with understated footwear in a matching neutral tone to keep the line clean.",
      220,
    ),
  };
}

export async function classifyGarment(garmentImage: ParsedImage) {
  const response = await generateVisionWithFallback(
    FAST_VISION_CHAIN,
    {
      parts: [
        { inlineData: { mimeType: garmentImage.mimeType, data: garmentImage.data } },
        {
          text: `Identify the primary garment shown in this image. Return:
- garment_type chosen strictly from [${ALLOWED_CATEGORIES.join(", ")}]
- color as a concise 1-2 word color name (e.g. "Espresso", "Slate blue", "Ivory")
- label as a short 2-4 word garment title (e.g. "Tailored wool blazer", "Midi silk dress")
- fit_area chosen strictly from ["tops", "bottoms", "one-pieces"] ("tops" for shirts, blouses, knitwear, jackets, blazers, coats; "bottoms" for trousers, jeans, shorts, skirts; "one-pieces" for dresses, jumpsuits, full-length sets)
- photo_type chosen strictly from ["flat-lay", "model"] ("model" only if worn by a visible human model; "flat-lay" for product cutouts, ghost mannequin, hangers, or flat-lays).`,
        },
      ],
    },
    {
      responseMimeType: "application/json",
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          garment_type: {
            type: Type.STRING,
            enum: [...ALLOWED_CATEGORIES],
          },
          color: { type: Type.STRING },
          label: { type: Type.STRING },
          fit_area: {
            type: Type.STRING,
            enum: ["tops", "bottoms", "one-pieces"],
          },
          photo_type: {
            type: Type.STRING,
            enum: ["flat-lay", "model"],
          },
        },
        required: ["garment_type", "color", "label", "fit_area", "photo_type"],
      },
    },
  );

  const parsed = parseJsonResponse<{
    garment_type: string;
    color: string;
    label: string;
    fit_area: string;
    photo_type: string;
  }>(response.text, "Could not classify garment.");

  const garment_type = (ALLOWED_CATEGORIES as readonly string[]).includes(parsed.garment_type)
    ? parsed.garment_type
    : "Other";

  const fit_area =
    parsed.fit_area === "bottoms" || parsed.fit_area === "one-pieces" || parsed.fit_area === "tops"
      ? parsed.fit_area
      : garment_type === "Bottom" || garment_type === "Skirt"
        ? "bottoms"
        : garment_type === "Dress" || garment_type === "Jumpsuit" || garment_type === "Set"
          ? "one-pieces"
          : "tops";

  const photo_type = parsed.photo_type === "model" ? "model" : "flat-lay";

  return {
    garment_type,
    color: sanitizeShortText(parsed.color, "Neutral", 32),
    label: sanitizeShortText(parsed.label, "Saved piece", 48),
    fit_area,
    photo_type,
  };
}

export async function detectHeadContour(
  originalImage: ParsedImage,
  generatedImage: ParsedImage,
) {
  const regionSchema = {
    type: Type.OBJECT,
    properties: {
      detected: { type: Type.BOOLEAN },
      faceBox: {
        type: Type.ARRAY,
        items: { type: Type.NUMBER },
        description: "[ymin, xmin, ymax, xmax] normalized 0 to 1000 around the face skin only (forehead to chin, cheek to cheek).",
      },
      leftEye: {
        type: Type.ARRAY,
        items: { type: Type.NUMBER },
        description: "[x, y] normalized 0 to 1000 of the viewer's left eye pupil.",
      },
      rightEye: {
        type: Type.ARRAY,
        items: { type: Type.NUMBER },
        description: "[x, y] normalized 0 to 1000 of the viewer's right eye pupil.",
      },
      polygon: {
        type: Type.ARRAY,
        items: {
          type: Type.ARRAY,
          items: { type: Type.NUMBER },
        },
        description: "18 to 28 clockwise [x, y] points normalized 0 to 1000 tracing the exact silhouette of the person's full hair and face down to the jawline/chin (excluding clothing collar and shoulders).",
      },
    },
    required: ["detected", "faceBox", "leftEye", "rightEye", "polygon"],
  };

  const response = await generateVisionWithFallback(
    FAST_VISION_CHAIN,
    {
      parts: [
        { inlineData: { mimeType: originalImage.mimeType, data: originalImage.data } },
        { inlineData: { mimeType: generatedImage.mimeType, data: generatedImage.data } },
        {
          text: "Locate the person's face and entire hair silhouette in image 1 (`original`) and image 2 (`generated`). Return normalized 0..1000 coordinates for the tight `faceBox` [ymin, xmin, ymax, xmax], both eye pupil centers (`leftEye`, `rightEye` as [x, y] from the viewer's perspective), and a smooth clockwise `polygon` of 18-26 [x, y] coordinates enclosing the entire hair mass, ears, and face down cleanly along the jawline without including shirt collars or clothing.",
        },
      ],
    },
    {
      responseMimeType: "application/json",
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          original: regionSchema,
          generated: regionSchema,
        },
        required: ["original", "generated"],
      },
    },
  );

  return parseJsonResponse(
    response.text,
    "Could not detect face and hair region.",
  );
}

export interface MixInputItem {
  id: string;
  label: string;
  garmentType: string;
  color: string;
  occasion: string;
  image?: ParsedImage;
}

export async function suggestWardrobeMixes(
  items: MixInputItem[],
  occasion: string,
) {
  if (items.length < 2) {
    throw new ApiError(400, "Save at least 2 wardrobe items to build combinations.");
  }
  const safeOccasion = sanitizeShortText(occasion, "Versatile", 60);

  const parts: Array<
    { text: string } | { inlineData: { mimeType: string; data: string } }
  > = [
    {
      text: `You are styling outfit combinations using EXCLUSIVELY the saved garments listed below for the occasion "${safeOccasion}". Return AT MOST 2 distinct combinations. Rules:\n- Use ONLY exact item IDs from the provided list. Never invent or reference unsaved clothing items.\n- Each combination must combine 2 (or at most 3) distinct wearable items that make practical sense together (for example, outerwear layered over a dress, or a top paired with trousers/skirt, or blazer over a top — avoid pairing two incompatible dresses or two coats unless clearly intentional).\n- If the saved garments only allow 1 sensible pairing, return 1 combination.\n- Judge strictly the garments (color harmony, texture, silhouette, layering) — never the wearer's body or face.\n\nSaved wardrobe catalog:`,
    },
  ];

  const validIds = new Set<string>();
  for (const item of items.slice(0, 12)) {
    validIds.add(item.id);
    parts.push({
      text: `Item ID: ${item.id} | Label: ${item.label} | Type: ${item.garmentType} | Color: ${item.color} | Previously styled for: ${item.occasion}`,
    });
    if (item.image) {
      parts.push({
        inlineData: { mimeType: item.image.mimeType, data: item.image.data },
      });
    }
  }

  const response = await generateVisionWithFallback(
    FAST_VISION_CHAIN,
    { parts },
    {
      responseMimeType: "application/json",
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          combinations: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                title: {
                  type: Type.STRING,
                  description: "Short 2 to 5 word combination title in sentence case.",
                },
                itemIds: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                  description: "Exact IDs from the provided saved wardrobe items (2 to 3 items).",
                },
                rationale: {
                  type: Type.STRING,
                  description: "1 to 2 concise sentences explaining why these saved garments pair well together.",
                },
                stylingNote: {
                  type: Type.STRING,
                  description: "1 short note on how to layer or finish the pairing.",
                },
              },
              required: ["title", "itemIds", "rationale", "stylingNote"],
            },
          },
        },
        required: ["combinations"],
      },
    },
    18_000,
  );

  const parsed = parseJsonResponse<{
    combinations: Array<{
      title: string;
      itemIds: string[];
      rationale: string;
      stylingNote: string;
    }>;
  }>(response.text, "Could not suggest combinations right now.");

  const seenKeys = new Set<string>();
  const combinations = (Array.isArray(parsed.combinations) ? parsed.combinations : [])
    .map((combo, index) => {
      const uniqueIds = Array.from(
        new Set(
          (Array.isArray(combo.itemIds) ? combo.itemIds : []).filter(
            (id): id is string => typeof id === "string" && validIds.has(id),
          ),
        ),
      ).slice(0, 3);
      return {
        id: `mix-${index + 1}-${uniqueIds.join("-")}`,
        title: sanitizeShortText(combo.title, `Pairing ${index + 1}`, 56),
        itemIds: uniqueIds,
        rationale: sanitizeShortText(
          combo.rationale,
          "Complementary tones and balanced proportions let these saved pieces layer smoothly.",
          240,
        ),
        stylingNote: sanitizeShortText(
          combo.stylingNote,
          "Keep shoes and bag minimal so the saved silhouettes stay central.",
          180,
        ),
        occasion: safeOccasion,
      };
    })
    .filter((combo) => {
      if (combo.itemIds.length < 2) return false;
      const key = [...combo.itemIds].sort().join("|");
      if (seenKeys.has(key)) return false;
      seenKeys.add(key);
      return true;
    })
    .slice(0, 2);

  return { combinations };
}
