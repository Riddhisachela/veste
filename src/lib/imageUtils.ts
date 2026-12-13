import type { ImageAsset } from "../types";

const MAX_UPLOAD_BYTES = 18 * 1024 * 1024;
const ACCEPTED_TYPES = new Set([
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
  "image/heic",
  "image/heif",
]);

export function loadHtmlImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.decoding = "async";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Could not decode the selected image."));
    img.src = src;
  });
}

function fitDimensions(srcW: number, srcH: number, maxEdge: number) {
  const longest = Math.max(srcW, srcH);
  if (longest <= maxEdge) {
    return { width: Math.round(srcW), height: Math.round(srcH) };
  }
  const scale = maxEdge / longest;
  return {
    width: Math.max(1, Math.round(srcW * scale)),
    height: Math.max(1, Math.round(srcH * scale)),
  };
}

async function decodeBlobToCanvas(
  blob: Blob,
  maxEdge: number,
  quality: number,
): Promise<{ dataUrl: string; width: number; height: number }> {
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(blob, {
        imageOrientation: "from-image",
      });
      try {
        const { width, height } = fitDimensions(bitmap.width, bitmap.height, maxEdge);
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        if (!ctx) throw new Error("Canvas is unavailable in this browser.");
        ctx.fillStyle = "#FFFFFF";
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(bitmap, 0, 0, width, height);
        return {
          dataUrl: canvas.toDataURL("image/jpeg", quality),
          width,
          height,
        };
      } finally {
        bitmap.close();
      }
    } catch {
      // Fall through to HTMLImageElement decoding below
    }
  }

  const objectUrl = URL.createObjectURL(blob);
  try {
    const img = await loadHtmlImage(objectUrl);
    const { width, height } = fitDimensions(img.naturalWidth, img.naturalHeight, maxEdge);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas is unavailable in this browser.");
    ctx.fillStyle = "#FFFFFF";
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);
    return {
      dataUrl: canvas.toDataURL("image/jpeg", quality),
      width,
      height,
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export async function readAndNormalizeFile(
  file: File,
  maxEdge = 1200,
  quality = 0.88,
): Promise<ImageAsset> {
  if (file.size > MAX_UPLOAD_BYTES) {
    throw new Error("Please select an image smaller than 18 MB.");
  }
  const type = file.type.toLowerCase();
  if (type && !ACCEPTED_TYPES.has(type) && !type.startsWith("image/")) {
    throw new Error("Please upload a JPEG, PNG, or WebP photo.");
  }
  try {
    const result = await decodeBlobToCanvas(file, maxEdge, quality);
    return {
      ...result,
      name: file.name,
    };
  } catch {
    throw new Error(
      "This photo format could not be read. Please choose a JPEG, PNG, or WebP image.",
    );
  }
}

export async function urlToImageAsset(
  url: string,
  name: string,
  maxEdge = 1200,
  quality = 0.88,
): Promise<ImageAsset> {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error("Could not load the sample studio image.");
  }
  const blob = await response.blob();
  const result = await decodeBlobToCanvas(blob, maxEdge, quality);
  return { ...result, name };
}

export async function compressDataUrl(
  dataUrl: string,
  maxEdge = 760,
  quality = 0.8,
): Promise<string> {
  const img = await loadHtmlImage(dataUrl);
  const { width, height } = fitDimensions(img.naturalWidth, img.naturalHeight, maxEdge);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return dataUrl;
  ctx.fillStyle = "#FFFFFF";
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(img, 0, 0, width, height);
  return canvas.toDataURL("image/jpeg", quality);
}

export function downloadDataUrl(dataUrl: string, filename: string) {
  const link = document.createElement("a");
  link.href = dataUrl;
  link.download = filename;
  link.rel = "noopener";
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}
