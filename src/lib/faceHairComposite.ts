import type { ImageSegmenter } from "@mediapipe/tasks-vision";
import type { CompositeOutput, HeadRegionData } from "../types";
import { getHeadRegionApi } from "./api";
import { loadHtmlImage } from "./imageUtils";

const MEDIAPIPE_WASM_URL =
  "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.22-rc.20250304/wasm";
const SELFIE_MULTICLASS_MODEL_URL =
  "https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_multiclass_256x256/float32/latest/selfie_multiclass_256x256.tflite";

// MediaPipe selfie_multiclass_256x256 channel indices
const CLASS_HAIR = 1;
const CLASS_FACE_SKIN = 3;
const CLASS_CLOTHES = 4;

let segmenterPromise: Promise<ImageSegmenter | null> | null = null;

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new Error("timeout")), ms);
    promise.then(
      (value) => {
        window.clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        window.clearTimeout(timer);
        reject(err);
      },
    );
  });
}

async function getSegmenter(): Promise<ImageSegmenter | null> {
  if (!segmenterPromise) {
    segmenterPromise = (async () => {
      try {
        const vision = await withTimeout(import("@mediapipe/tasks-vision"), 5000);
        const fileset = await withTimeout(
          vision.FilesetResolver.forVisionTasks(MEDIAPIPE_WASM_URL),
          7000,
        );
        const segmenter = await withTimeout(
          vision.ImageSegmenter.createFromOptions(fileset, {
            baseOptions: {
              modelAssetPath: SELFIE_MULTICLASS_MODEL_URL,
            },
            runningMode: "IMAGE",
            outputCategoryMask: false,
            outputConfidenceMasks: true,
          }),
          9000,
        );
        return segmenter;
      } catch {
        return null;
      }
    })();
  }
  return segmenterPromise;
}

function drawCover(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  targetW: number,
  targetH: number,
) {
  const srcRatio = img.naturalWidth / img.naturalHeight;
  const dstRatio = targetW / targetH;
  let drawW = targetW;
  let drawH = targetH;
  let offsetX = 0;
  let offsetY = 0;
  if (Math.abs(srcRatio - dstRatio) > 0.008) {
    if (srcRatio > dstRatio) {
      drawH = targetH;
      drawW = targetH * srcRatio;
      offsetX = (targetW - drawW) / 2;
    } else {
      drawW = targetW;
      drawH = targetW / srcRatio;
      offsetY = (targetH - drawH) / 2;
    }
  }
  ctx.drawImage(img, offsetX, offsetY, drawW, drawH);
}

interface MaskStats {
  count: number;
  cx: number;
  cy: number;
  radius: number;
  minY: number;
  maxY: number;
  minX: number;
  maxX: number;
}

function measureFaceStats(
  faceProb: Float32Array,
  w: number,
  h: number,
  threshold = 0.42,
): MaskStats | null {
  let weightSum = 0;
  let sumX = 0;
  let sumY = 0;
  let minX = w;
  let maxX = 0;
  let minY = h;
  let maxY = 0;
  let count = 0;

  for (let y = 0; y < h; y++) {
    const rowOffset = y * w;
    for (let x = 0; x < w; x++) {
      const p = faceProb[rowOffset + x];
      if (p >= threshold) {
        count++;
        weightSum += p;
        sumX += x * p;
        sumY += y * p;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (count < 24 || weightSum <= 0) return null;
  const cx = sumX / weightSum;
  const cy = sumY / weightSum;

  let varSum = 0;
  for (let y = minY; y <= maxY; y++) {
    const rowOffset = y * w;
    for (let x = minX; x <= maxX; x++) {
      const p = faceProb[rowOffset + x];
      if (p >= threshold) {
        const dx = x - cx;
        const dy = y - cy;
        varSum += (dx * dx + dy * dy) * p;
      }
    }
  }
  const radius = Math.sqrt(varSum / weightSum);
  return { count, cx, cy, radius, minY, maxY, minX, maxX };
}

/**
 * Flood-fills enclosed holes inside a binary mask so eyes, eyebrows, glasses,
 * nostrils, and lips stay solidly opaque when compositing the face & hair back.
 */
function fillEnclosedHoles(binary: Uint8Array, w: number, h: number): Uint8Array {
  const outside = new Uint8Array(w * h);
  const queue = new Int32Array(w * h);
  let head = 0;
  let tail = 0;

  const enqueue = (idx: number) => {
    if (outside[idx] === 0 && binary[idx] === 0) {
      outside[idx] = 1;
      queue[tail++] = idx;
    }
  };

  for (let x = 0; x < w; x++) {
    enqueue(x);
    enqueue((h - 1) * w + x);
  }
  for (let y = 1; y < h - 1; y++) {
    enqueue(y * w);
    enqueue(y * w + (w - 1));
  }

  while (head < tail) {
    const idx = queue[head++];
    const x = idx % w;
    const y = (idx - x) / w;
    if (x > 0) enqueue(idx - 1);
    if (x < w - 1) enqueue(idx + 1);
    if (y > 0) enqueue(idx - w);
    if (y < h - 1) enqueue(idx + w);
  }

  const filled = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) {
    filled[i] = outside[i] === 0 ? 1 : 0;
  }
  return filled;
}

function dilateBinary(src: Uint8Array, w: number, h: number, radius: number): Uint8Array {
  if (radius <= 0) return src;
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - radius);
    const y1 = Math.min(h - 1, y + radius);
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - radius);
      const x1 = Math.min(w - 1, x + radius);
      let found = 0;
      for (let yy = y0; yy <= y1 && !found; yy++) {
        const row = yy * w;
        for (let xx = x0; xx <= x1; xx++) {
          if (src[row + xx]) {
            found = 1;
            break;
          }
        }
      }
      out[y * w + x] = found;
    }
  }
  return out;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Computes conservative seam luminance gain (clamped within +/-8%) along the
 * boundary band between the aligned original face/hair pixels and the generated
 * image, keeping the interior face pixels faithful to the original skin tone
 * while dissolving faint lighting halos at the transition edge.
 */
function blendWithSeamHarmony(
  baseCtx: CanvasRenderingContext2D,
  alignedSrcCanvas: HTMLCanvasElement,
  matteCanvas: HTMLCanvasElement,
  width: number,
  height: number,
) {
  const baseData = baseCtx.getImageData(0, 0, width, height);
  const srcCtx = alignedSrcCanvas.getContext("2d");
  const matteCtx = matteCanvas.getContext("2d");
  if (!srcCtx || !matteCtx) return;

  const srcPixels = srcCtx.getImageData(0, 0, width, height).data;
  const mattePixels = matteCtx.getImageData(0, 0, width, height).data;
  const dst = baseData.data;

  let sr = 0;
  let sg = 0;
  let sb = 0;
  let dr = 0;
  let dg = 0;
  let db = 0;
  let ringWeight = 0;

  // Measure narrow transition ring
  for (let i = 0; i < dst.length; i += 4) {
    const a = mattePixels[i + 3] / 255;
    if (a > 0.15 && a < 0.85) {
      const w = 1 - Math.abs(a - 0.5) * 2;
      sr += srcPixels[i] * w;
      sg += srcPixels[i + 1] * w;
      sb += srcPixels[i + 2] * w;
      dr += dst[i] * w;
      dg += dst[i + 1] * w;
      db += dst[i + 2] * w;
      ringWeight += w;
    }
  }

  let gainR = 1;
  let gainG = 1;
  let gainB = 1;
  if (ringWeight > 30) {
    gainR = clamp((dr / ringWeight + 8) / (sr / ringWeight + 8), 0.92, 1.08);
    gainG = clamp((dg / ringWeight + 8) / (sg / ringWeight + 8), 0.92, 1.08);
    gainB = clamp((db / ringWeight + 8) / (sb / ringWeight + 8), 0.92, 1.08);
  }

  for (let i = 0; i < dst.length; i += 4) {
    const rawAlpha = mattePixels[i + 3] / 255;
    if (rawAlpha <= 0.004) continue;
    const alpha = smoothstep(0.02, 0.96, rawAlpha);
    // Apply exposure harmonization only toward the outer feathered rim
    const rimFactor = clamp(1 - smoothstep(0.45, 0.95, alpha), 0, 1);
    const rAdj = clamp(srcPixels[i] * (1 + (gainR - 1) * rimFactor), 0, 255);
    const gAdj = clamp(srcPixels[i + 1] * (1 + (gainG - 1) * rimFactor), 0, 255);
    const bAdj = clamp(srcPixels[i + 2] * (1 + (gainB - 1) * rimFactor), 0, 255);

    const inv = 1 - alpha;
    dst[i] = Math.round(rAdj * alpha + dst[i] * inv);
    dst[i + 1] = Math.round(gAdj * alpha + dst[i + 1] * inv);
    dst[i + 2] = Math.round(bAdj * alpha + dst[i + 2] * inv);
    dst[i + 3] = 255;
  }

  baseCtx.putImageData(baseData, 0, 0);
}

interface SimilarityTransform {
  scale: number;
  angle: number;
  srcCx: number;
  srcCy: number;
  dstCx: number;
  dstCy: number;
}

function renderAligned(
  source: HTMLCanvasElement | HTMLImageElement,
  width: number,
  height: number,
  transform: SimilarityTransform,
): HTMLCanvasElement {
  const out = document.createElement("canvas");
  out.width = width;
  out.height = height;
  const ctx = out.getContext("2d");
  if (!ctx) return out;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.translate(transform.dstCx, transform.dstCy);
  if (transform.angle !== 0) {
    ctx.rotate(transform.angle);
  }
  ctx.scale(transform.scale, transform.scale);
  ctx.translate(-transform.srcCx, -transform.srcCy);
  ctx.drawImage(source, 0, 0, width, height);
  return out;
}

function featherCanvas(
  rawMask: HTMLCanvasElement,
  width: number,
  height: number,
  blurPx: number,
  genClothesCanvas?: HTMLCanvasElement,
): HTMLCanvasElement {
  const blurred = document.createElement("canvas");
  blurred.width = width;
  blurred.height = height;
  const ctx = blurred.getContext("2d");
  if (!ctx) return rawMask;

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.filter = `blur(${blurPx.toFixed(1)}px)`;
  ctx.drawImage(rawMask, 0, 0, width, height);
  ctx.filter = "none";

  // Reinforce interior face/hair opacity while retaining soft feathered edge
  ctx.globalCompositeOperation = "source-over";
  ctx.globalAlpha = 0.55;
  ctx.drawImage(rawMask, 0, 0, width, height);
  ctx.globalAlpha = 1;

  // Slightly soften transition if generated high collar rises over lower hair tips
  if (genClothesCanvas) {
    ctx.globalCompositeOperation = "destination-out";
    ctx.filter = `blur(${(blurPx * 0.7).toFixed(1)}px)`;
    ctx.drawImage(genClothesCanvas, 0, 0, width, height);
    ctx.filter = "none";
    ctx.globalCompositeOperation = "source-over";
  }

  return blurred;
}

async function compositeWithMediaPipe(
  srcCanvas: HTMLCanvasElement,
  genCanvas: HTMLCanvasElement,
  width: number,
  height: number,
): Promise<CompositeOutput | null> {
  const segmenter = await getSegmenter();
  if (!segmenter) return null;

  const srcResult = segmenter.segment(srcCanvas);
  const genResult = segmenter.segment(genCanvas);

  try {
    const srcMasks = srcResult.confidenceMasks;
    const genMasks = genResult.confidenceMasks;
    if (!srcMasks || !genMasks || srcMasks.length <= CLASS_CLOTHES || genMasks.length <= CLASS_CLOTHES) {
      return null;
    }

    const maskW = srcMasks[CLASS_FACE_SKIN].width;
    const maskH = srcMasks[CLASS_FACE_SKIN].height;
    const srcHair = srcMasks[CLASS_HAIR].getAsFloat32Array();
    const srcFace = srcMasks[CLASS_FACE_SKIN].getAsFloat32Array();
    const genFace = genMasks[CLASS_FACE_SKIN].getAsFloat32Array();
    const genClothes = genMasks[CLASS_CLOTHES].getAsFloat32Array();

    const srcStats = measureFaceStats(srcFace, maskW, maskH, 0.42);
    const genStats = measureFaceStats(genFace, maskW, maskH, 0.42);
    if (!srcStats || !genStats) {
      return null;
    }

    const rawScale = srcStats.radius > 1 ? genStats.radius / srcStats.radius : 1;
    const scale = clamp(rawScale, 0.92, 1.08);
    const maxShiftX = width * 0.06;
    const maxShiftY = height * 0.06;
    const srcCx = (srcStats.cx / maskW) * width;
    const srcCy = (srcStats.cy / maskH) * height;
    const dstCx = srcCx + clamp((genStats.cx / maskW) * width - srcCx, -maxShiftX, maxShiftX);
    const dstCy = srcCy + clamp((genStats.cy / maskH) * height - srcCy, -maxShiftY, maxShiftY);

    const transform: SimilarityTransform = {
      scale,
      angle: 0,
      srcCx,
      srcCy,
      dstCx,
      dstCy,
    };

    // Binary union of face-skin + hair, dilated minimally and hole-filled
    const unionBinary = new Uint8Array(maskW * maskH);
    const faceHeightMask = Math.max(4, srcStats.maxY - srcStats.minY);
    const collarLimitY = srcStats.maxY + faceHeightMask * 1.35;

    for (let y = 0; y < maskH; y++) {
      const row = y * maskW;
      for (let x = 0; x < maskW; x++) {
        const idx = row + x;
        const pFace = srcFace[idx];
        const pHair = y <= collarLimitY ? srcHair[idx] : 0;
        if (pFace >= 0.36 || pHair >= 0.44 || pFace + pHair >= 0.56) {
          unionBinary[idx] = 1;
        }
      }
    }

    const holeFilled = fillEnclosedHoles(unionBinary, maskW, maskH);
    const dilated = dilateBinary(holeFilled, maskW, maskH, 1);

    const smallMaskCanvas = document.createElement("canvas");
    smallMaskCanvas.width = maskW;
    smallMaskCanvas.height = maskH;
    const smallCtx = smallMaskCanvas.getContext("2d");
    if (!smallCtx) return null;
    const smallImg = smallCtx.createImageData(maskW, maskH);

    // Restrict soft neck/collar cutoff solely to the band below the user's chin
    const chinCutY = srcStats.maxY + faceHeightMask * 0.04;
    for (let y = 0; y < maskH; y++) {
      const row = y * maskW;
      for (let x = 0; x < maskW; x++) {
        const idx = row + x;
        const softUnion = clamp(
          Math.max(srcFace[idx] * 1.35, srcHair[idx] * 1.18),
          0,
          1,
        );
        let alpha = holeFilled[idx] ? Math.max(softUnion, 0.96) : dilated[idx] ? softUnion * 0.65 : 0;
        if (y > chinCutY && srcHair[idx] < 0.5) {
          const fade = 1 - smoothstep(chinCutY, chinCutY + faceHeightMask * 0.14, y);
          alpha *= fade;
        }
        const p = idx * 4;
        smallImg.data[p] = 255;
        smallImg.data[p + 1] = 255;
        smallImg.data[p + 2] = 255;
        smallImg.data[p + 3] = Math.round(clamp(alpha, 0, 1) * 255);
      }
    }
    smallCtx.putImageData(smallImg, 0, 0);

    // Protect high collars strictly below generated chin when garment overlaps neck
    const genMaskW = genMasks[CLASS_CLOTHES].width;
    const genMaskH = genMasks[CLASS_CLOTHES].height;
    const collarCanvas = document.createElement("canvas");
    collarCanvas.width = genMaskW;
    collarCanvas.height = genMaskH;
    const collarCtx = collarCanvas.getContext("2d");
    if (collarCtx) {
      const collarImg = collarCtx.createImageData(genMaskW, genMaskH);
      const genChinY = genStats.maxY + (genStats.maxY - genStats.minY) * 0.02;
      for (let y = 0; y < genMaskH; y++) {
        if (y < genChinY) continue;
        const row = y * genMaskW;
        const depthFade = smoothstep(genChinY, genChinY + (genStats.maxY - genStats.minY) * 0.14, y);
        for (let x = 0; x < genMaskW; x++) {
          const idx = row + x;
          const clothProb = genClothes[idx];
          if (clothProb > 0.68 && genFace[idx] < 0.25) {
            const p = idx * 4;
            collarImg.data[p] = 255;
            collarImg.data[p + 1] = 255;
            collarImg.data[p + 2] = 255;
            collarImg.data[p + 3] = Math.round(clamp((clothProb - 0.68) / 0.32, 0, 1) * depthFade * 185);
          }
        }
      }
      collarCtx.putImageData(collarImg, 0, 0);
    }

    const alignedSrc = renderAligned(srcCanvas, width, height, transform);
    const alignedMask = renderAligned(smallMaskCanvas, width, height, transform);
    const faceHeightPx = ((srcStats.maxY - srcStats.minY) / maskH) * height;
    const blurPx = clamp(faceHeightPx * 0.04, 2.2, 9.5);
    const featheredMatte = featherCanvas(alignedMask, width, height, blurPx, collarCanvas);

    const outputCanvas = document.createElement("canvas");
    outputCanvas.width = width;
    outputCanvas.height = height;
    const outCtx = outputCanvas.getContext("2d");
    if (!outCtx) return null;
    outCtx.drawImage(genCanvas, 0, 0);

    blendWithSeamHarmony(outCtx, alignedSrc, featheredMatte, width, height);

    return {
      dataUrl: outputCanvas.toDataURL("image/jpeg", 0.92),
      applied: true,
      method: "multiclass",
    };
  } finally {
    srcResult.close();
    genResult.close();
  }
}

function validPair(pt: unknown): pt is [number, number] {
  return (
    Array.isArray(pt) &&
    pt.length >= 2 &&
    Number.isFinite(pt[0]) &&
    Number.isFinite(pt[1])
  );
}

function drawSmoothPolygon(
  ctx: CanvasRenderingContext2D,
  points: Array<[number, number]>,
  width: number,
  height: number,
) {
  const scaled = points.map(([x, y]) => [(x / 1000) * width, (y / 1000) * height] as const);
  const n = scaled.length;
  if (n < 3) return;
  ctx.beginPath();
  const startMidX = (scaled[n - 1][0] + scaled[0][0]) / 2;
  const startMidY = (scaled[n - 1][1] + scaled[0][1]) / 2;
  ctx.moveTo(startMidX, startMidY);
  for (let i = 0; i < n; i++) {
    const curr = scaled[i];
    const next = scaled[(i + 1) % n];
    const midX = (curr[0] + next[0]) / 2;
    const midY = (curr[1] + next[1]) / 2;
    ctx.quadraticCurveTo(curr[0], curr[1], midX, midY);
  }
  ctx.closePath();
  ctx.fill();
}

function computeContourTransform(
  orig: HeadRegionData,
  gen: HeadRegionData,
  width: number,
  height: number,
): { transform: SimilarityTransform; faceHeightPx: number } | null {
  if (!orig.detected || !gen.detected) return null;
  if (!Array.isArray(orig.faceBox) || orig.faceBox.length < 4) return null;
  if (!Array.isArray(gen.faceBox) || gen.faceBox.length < 4) return null;

  const [oY1, oX1, oY2, oX2] = orig.faceBox;
  const [gY1, gX1, gY2, gX2] = gen.faceBox;
  const oH = ((oY2 - oY1) / 1000) * height;
  const gH = ((gY2 - gY1) / 1000) * height;
  if (oH < 16 || gH < 16) return null;

  let srcCx = (((oX1 + oX2) / 2) / 1000) * width;
  let srcCy = (((oY1 + oY2) / 2) / 1000) * height;
  let dstCx = (((gX1 + gX2) / 2) / 1000) * width;
  let dstCy = (((gY1 + gY2) / 2) / 1000) * height;
  let scale = gH / oH;
  let angle = 0;

  if (
    validPair(orig.leftEye) &&
    validPair(orig.rightEye) &&
    validPair(gen.leftEye) &&
    validPair(gen.rightEye)
  ) {
    const olx = (orig.leftEye[0] / 1000) * width;
    const oly = (orig.leftEye[1] / 1000) * height;
    const orx = (orig.rightEye[0] / 1000) * width;
    const ory = (orig.rightEye[1] / 1000) * height;
    const glx = (gen.leftEye[0] / 1000) * width;
    const gly = (gen.leftEye[1] / 1000) * height;
    const grx = (gen.rightEye[0] / 1000) * width;
    const gry = (gen.rightEye[1] / 1000) * height;
    const oDist = Math.hypot(orx - olx, ory - oly);
    const gDist = Math.hypot(grx - glx, gry - gly);
    if (oDist > 8 && gDist > 8) {
      srcCx = (olx + orx) / 2;
      srcCy = (oly + ory) / 2;
      dstCx = (glx + grx) / 2;
      dstCy = (gly + gry) / 2;
      scale = gDist / oDist;
      const dAngle = Math.atan2(gry - gly, grx - glx) - Math.atan2(ory - oly, orx - olx);
      angle = clamp(dAngle, -0.087, 0.087); // max +/- 5 degrees
    }
  }

  return {
    transform: {
      scale: clamp(scale, 0.92, 1.08),
      angle,
      srcCx,
      srcCy,
      dstCx: srcCx + clamp(dstCx - srcCx, -width * 0.06, width * 0.06),
      dstCy: srcCy + clamp(dstCy - srcCy, -height * 0.06, height * 0.06),
    },
    faceHeightPx: oH,
  };
}

async function compositeWithVisionContour(
  srcCanvas: HTMLCanvasElement,
  genCanvas: HTMLCanvasElement,
  width: number,
  height: number,
): Promise<CompositeOutput | null> {
  const probeW = Math.min(width, 640);
  const probeH = Math.round((probeW / width) * height);

  const makeProbe = (canvas: HTMLCanvasElement) => {
    const c = document.createElement("canvas");
    c.width = probeW;
    c.height = probeH;
    const ctx = c.getContext("2d");
    ctx?.drawImage(canvas, 0, 0, probeW, probeH);
    return c.toDataURL("image/jpeg", 0.78);
  };

  try {
    const regions = await getHeadRegionApi(makeProbe(srcCanvas), makeProbe(genCanvas));
    const solved = computeContourTransform(regions.original, regions.generated, width, height);
    if (!solved) return null;

    const polygon = Array.isArray(regions.original.polygon)
      ? regions.original.polygon.filter(validPair)
      : [];
    if (polygon.length < 6) return null;

    const maskCanvas = document.createElement("canvas");
    maskCanvas.width = width;
    maskCanvas.height = height;
    const mCtx = maskCanvas.getContext("2d");
    if (!mCtx) return null;
    mCtx.fillStyle = "#FFFFFF";
    drawSmoothPolygon(mCtx, polygon, width, height);

    const alignedSrc = renderAligned(srcCanvas, width, height, solved.transform);
    const alignedMask = renderAligned(maskCanvas, width, height, solved.transform);
    const blurPx = clamp(solved.faceHeightPx * 0.055, 3, 12);
    const featheredMatte = featherCanvas(alignedMask, width, height, blurPx);

    const outputCanvas = document.createElement("canvas");
    outputCanvas.width = width;
    outputCanvas.height = height;
    const outCtx = outputCanvas.getContext("2d");
    if (!outCtx) return null;
    outCtx.drawImage(genCanvas, 0, 0);

    blendWithSeamHarmony(outCtx, alignedSrc, featheredMatte, width, height);

    return {
      dataUrl: outputCanvas.toDataURL("image/jpeg", 0.92),
      applied: true,
      method: "contour",
    };
  } catch {
    return null;
  }
}

/**
 * Segments the user's face and hair on the original photo, aligns them to the
 * generated try-on portrait, and blends original pixels back seamlessly with
 * hole-filling, soft radial feathering, and subtle perimeter seam harmony.
 */
export async function compositeOriginalFaceAndHair(
  originalDataUrl: string,
  generatedDataUrl: string,
): Promise<CompositeOutput> {
  const [srcImg, genImg] = await Promise.all([
    loadHtmlImage(originalDataUrl),
    loadHtmlImage(generatedDataUrl),
  ]);

  const width = srcImg.naturalWidth;
  const height = srcImg.naturalHeight;

  const srcCanvas = document.createElement("canvas");
  srcCanvas.width = width;
  srcCanvas.height = height;
  const srcCtx = srcCanvas.getContext("2d");

  const genCanvas = document.createElement("canvas");
  genCanvas.width = width;
  genCanvas.height = height;
  const genCtx = genCanvas.getContext("2d");

  if (!srcCtx || !genCtx) {
    return { dataUrl: generatedDataUrl, applied: false, method: "none" };
  }

  srcCtx.drawImage(srcImg, 0, 0, width, height);
  drawCover(genCtx, genImg, width, height);

  const mpOutput = await compositeWithMediaPipe(srcCanvas, genCanvas, width, height);
  if (mpOutput) return mpOutput;

  const contourOutput = await compositeWithVisionContour(srcCanvas, genCanvas, width, height);
  if (contourOutput) return contourOutput;

  return {
    dataUrl: genCanvas.toDataURL("image/jpeg", 0.92),
    applied: false,
    method: "none",
  };
}
