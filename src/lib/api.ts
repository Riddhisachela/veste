import type {
  GarmentFitArea,
  GarmentMetadata,
  GarmentPhotoType,
  HeadContourResponse,
  OutfitMixSuggestion,
  PhotoCheckResult,
  ServiceErrorCode,
  StyleCritique,
} from "../types";

export class ClientApiError extends Error {
  status: number;
  code: ServiceErrorCode;
  retryAfterSeconds?: number;
  constructor(
    message: string,
    status: number,
    code: ServiceErrorCode = "UNKNOWN",
    retryAfterSeconds?: number,
  ) {
    super(message);
    this.status = status;
    this.code = code;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

function normalizeCode(raw: unknown, status: number): ServiceErrorCode {
  if (
    raw === "QUOTA_LIMIT" ||
    raw === "AUTH_ERROR" ||
    raw === "RATE_LIMITED" ||
    raw === "QUEUE_TIMEOUT" ||
    raw === "SERVICE_UNAVAILABLE" ||
    raw === "INVALID_IMAGE" ||
    raw === "CANCELLED"
  ) {
    return raw;
  }
  if (status === 401 || status === 403) return "AUTH_ERROR";
  if (status === 429) return "QUOTA_LIMIT";
  if (status === 504) return "QUEUE_TIMEOUT";
  if (status === 502 || status === 503) return "SERVICE_UNAVAILABLE";
  if (status === 400 || status === 413) return "INVALID_IMAGE";
  return "UNKNOWN";
}

function handleFetchError(err: unknown): never {
  if (err instanceof ClientApiError) throw err;
  if (err instanceof DOMException && err.name === "AbortError") {
    throw new ClientApiError("Request cancelled.", 499, "CANCELLED");
  }
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    throw new ClientApiError(
      "You appear to be offline. Reconnect to the internet and try again.",
      0,
      "SERVICE_UNAVAILABLE",
    );
  }
  throw new ClientApiError(
    "Could not reach the server. Check your connection and try again.",
    0,
    "SERVICE_UNAVAILABLE",
  );
}

async function postJson<T>(
  url: string,
  body: unknown,
  signal?: AbortSignal,
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal,
    });
  } catch (err) {
    handleFetchError(err);
  }

  let payload: unknown = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }

  if (!response.ok) {
    const rec =
      typeof payload === "object" && payload !== null
        ? (payload as Record<string, unknown>)
        : {};
    const message =
      typeof rec.error === "string"
        ? rec.error
        : `Request failed (${response.status}). Please try again.`;
    const retryAfter =
      typeof rec.retryAfterSeconds === "number"
        ? rec.retryAfterSeconds
        : undefined;
    throw new ClientApiError(
      message,
      response.status,
      normalizeCode(rec.code, response.status),
      retryAfter,
    );
  }
  return payload as T;
}

export interface TryOnApiResponse {
  resultImage: string;
  modelName: string;
  spaceId: string;
}

async function postTryOnStream(
  url: string,
  body: unknown,
  onStatus?: (message: string, provider?: string) => void,
  signal?: AbortSignal,
): Promise<TryOnApiResponse> {
  let response: Response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "text/event-stream, application/json",
      },
      body: JSON.stringify(body),
      signal,
    });
  } catch (err) {
    handleFetchError(err);
  }

  const contentType = response.headers.get("content-type") ?? "";
  if (!response.ok || !contentType.includes("text/event-stream") || !response.body) {
    let payload: Record<string, unknown> = {};
    try {
      payload = (await response.json()) as Record<string, unknown>;
    } catch {
      payload = {};
    }
    if (response.ok && typeof payload.resultImage === "string") {
      return {
        resultImage: payload.resultImage,
        modelName:
          typeof payload.modelName === "string"
            ? payload.modelName
            : "Open-source VTON",
        spaceId: typeof payload.spaceId === "string" ? payload.spaceId : "",
      };
    }
    const message =
      typeof payload.error === "string"
        ? payload.error
        : `Try-on service returned an error (${response.status}). Please try again.`;
    const retryAfter =
      typeof payload.retryAfterSeconds === "number"
        ? payload.retryAfterSeconds
        : undefined;
    throw new ClientApiError(
      message,
      response.status,
      normalizeCode(payload.code, response.status),
      retryAfter,
    );
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  const processLine = (line: string): TryOnApiResponse | null => {
    if (!line.startsWith("data:")) return null;
    const raw = line.slice(5).trim();
    if (!raw) return null;
    let event: Record<string, unknown>;
    try {
      event = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return null;
    }
    if (event.type === "status" && typeof event.message === "string") {
      onStatus?.(
        event.message,
        typeof event.provider === "string" ? event.provider : undefined,
      );
      return null;
    }
    if (event.type === "error") {
      const status = typeof event.status === "number" ? event.status : 503;
      const retryAfter =
        typeof event.retryAfterSeconds === "number"
          ? event.retryAfterSeconds
          : undefined;
      throw new ClientApiError(
        typeof event.error === "string"
          ? event.error
          : "Try-on generation failed. Please try again.",
        status,
        normalizeCode(event.code, status),
        retryAfter,
      );
    }
    if (event.type === "result" && typeof event.resultImage === "string") {
      return {
        resultImage: event.resultImage,
        modelName:
          typeof event.modelName === "string"
            ? event.modelName
            : "Open-source VTON",
        spaceId: typeof event.spaceId === "string" ? event.spaceId : "",
      };
    }
    return null;
  };

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let idx = buffer.indexOf("\n");
      while (idx !== -1) {
        const line = buffer.slice(0, idx).replace(/\r$/, "");
        buffer = buffer.slice(idx + 1);
        const result = processLine(line);
        if (result) {
          reader.cancel().catch(() => {});
          return result;
        }
        idx = buffer.indexOf("\n");
      }
    }
    if (buffer.trim()) {
      const trailing = processLine(buffer.trim());
      if (trailing) return trailing;
    }
  } catch (err) {
    handleFetchError(err);
  }

  throw new ClientApiError(
    "The connection closed before the try-on finished rendering. Please try again.",
    502,
    "SERVICE_UNAVAILABLE",
  );
}

export function checkPhotoApi(
  personImage: string,
  signal?: AbortSignal,
): Promise<PhotoCheckResult> {
  return postJson<PhotoCheckResult>("/api/check-photo", { personImage }, signal);
}

export function generateTryOnApi(
  params: {
    personImage: string;
    garmentImage: string;
    category: GarmentFitArea;
    photoType: GarmentPhotoType;
    description: string;
  },
  onStatus?: (message: string, provider?: string) => void,
  signal?: AbortSignal,
): Promise<TryOnApiResponse> {
  return postTryOnStream("/api/try-on", params, onStatus, signal);
}

export function generateMixTryOnApi(
  params: {
    personImage: string;
    garments: Array<{
      image: string;
      garmentType: string;
      label: string;
      category: GarmentFitArea;
      photoType?: GarmentPhotoType;
    }>;
  },
  onStatus?: (message: string, provider?: string) => void,
  signal?: AbortSignal,
): Promise<TryOnApiResponse> {
  return postTryOnStream("/api/try-on-mix", params, onStatus, signal);
}

export function getStyleCritiqueApi(
  resultImage: string,
  occasion: string,
  signal?: AbortSignal,
): Promise<StyleCritique> {
  return postJson<StyleCritique>(
    "/api/style-critique",
    { resultImage, occasion },
    signal,
  );
}

export function getGarmentInfoApi(
  garmentImage: string,
  signal?: AbortSignal,
): Promise<GarmentMetadata> {
  return postJson<GarmentMetadata>("/api/garment-info", { garmentImage }, signal);
}

export function getHeadRegionApi(
  originalImage: string,
  generatedImage: string,
): Promise<HeadContourResponse> {
  return postJson<HeadContourResponse>("/api/head-region", {
    originalImage,
    generatedImage,
  });
}

export function getWardrobeMixesApi(
  items: Array<{
    id: string;
    label: string;
    garmentType: string;
    color: string;
    occasion: string;
    garmentImage: string;
  }>,
  occasion: string,
): Promise<{ combinations: OutfitMixSuggestion[] }> {
  return postJson<{ combinations: OutfitMixSuggestion[] }>("/api/mix-wardrobe", {
    items,
    occasion,
  });
}
