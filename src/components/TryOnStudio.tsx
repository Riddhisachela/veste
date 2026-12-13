import { useEffect, useRef, useState } from "react";
import type { ChangeEvent, DragEvent } from "react";
import {
  AlertCircle,
  Camera,
  Check,
  Download,
  Eye,
  EyeOff,
  Loader2,
  RotateCcw,
  Shirt,
  Upload,
  UserRound,
  X,
} from "lucide-react";
import { downloadDataUrl } from "../lib/imageUtils";
import { EDITORIAL_MODEL_SAMPLE, STUDIO_GARMENT_SAMPLES } from "../lib/samples";
import {
  FIT_AREA_OPTIONS,
  OCCASION_OPTIONS,
  PHOTO_TYPE_OPTIONS,
} from "../types";
import type {
  ConsentRecord,
  GarmentCategory,
  GarmentFitArea,
  GarmentPhotoType,
  ImageAsset,
  PhotoCheckResult,
  ServiceErrorCode,
  StudioGarmentSample,
  TryOnResultState,
  TryOnStage,
} from "../types";
import { CameraCaptureModal } from "./CameraCaptureModal";
import { CompareSlider } from "./CompareSlider";
import { SafeImage } from "./SafeImage";
import { TryOnResultPanel } from "./TryOnResultPanel";

interface TryOnStudioProps {
  consent: ConsentRecord | null;
  personPhoto: ImageAsset | null;
  garmentPhoto: ImageAsset | null;
  selectedSampleId: string | null;
  fitArea: GarmentFitArea;
  photoType: GarmentPhotoType;
  classifyingGarment: boolean;
  occasion: string;
  customOccasion: string;
  checkingPhoto: boolean;
  photoCheck: PhotoCheckResult | null;
  photoCheckError: string | null;
  stage: TryOnStage;
  liveStatus: string | null;
  error: string | null;
  errorCode: ServiceErrorCode | null;
  result: TryOnResultState | null;
  refreshingCritique: boolean;
  critiqueError: string | null;
  savingLook: boolean;
  pendingMixTitle: string | null;
  onRequestConsent: (afterAccept: () => void) => void;
  onSelectPersonFile: (file: File) => void;
  onCapturePersonAsset: (asset: ImageAsset) => void;
  onClearPersonPhoto: () => void;
  onRetryPhotoCheck: () => void;
  onUseStudioModel: () => void;
  onSelectGarmentFile: (file: File) => void;
  onCaptureGarmentAsset: (asset: ImageAsset) => void;
  onClearGarmentPhoto: () => void;
  onUseSampleGarment: (sample: StudioGarmentSample) => void;
  onFitAreaChange: (value: GarmentFitArea) => void;
  onPhotoTypeChange: (value: GarmentPhotoType) => void;
  onOccasionChange: (value: string) => void;
  onCustomOccasionChange: (value: string) => void;
  onRunTryOn: () => void;
  onCancelTryOn: () => void;
  onRefreshCritique: (nextOccasion: string) => void;
  onSaveLook: (details: {
    label: string;
    garmentType: GarmentCategory;
    color: string;
  }) => void;
  onTryAnotherGarment: () => void;
  onResetSession: () => void;
  onOpenWardrobe: () => void;
  onOpenPrivacy: () => void;
  onDismissError: () => void;
  onResumePendingMix: () => void;
}

const STAGE_COPY: Record<
  Exclude<TryOnStage, "idle">,
  { step: string; detail: string; progressClass: string }
> = {
  checking: {
    step: "Checking your photo",
    detail: "Confirming one adult, head-to-toe framing, and clear lighting.",
    progressClass: "w-1/4",
  },
  generating: {
    step: "Generating try-on",
    detail: "Connecting to a free hosted open-source virtual try-on GPU.",
    progressClass: "w-3/5",
  },
  compositing: {
    step: "Preserving face and hair",
    detail: "Aligning and blending your original face and hair back in your browser.",
    progressClass: "w-4/5",
  },
  styling: {
    step: "Preparing styling notes",
    detail: "Reviewing silhouette, color palette, and occasion balance.",
    progressClass: "w-11/12",
  },
};

function isCoarseTouchDevice(): boolean {
  if (typeof window === "undefined") return false;
  return (
    window.matchMedia("(pointer: coarse)").matches &&
    /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent)
  );
}

function errorHeading(code: ServiceErrorCode | null): string {
  switch (code) {
    case "QUOTA_LIMIT":
      return "Free GPU quota reached";
    case "AUTH_ERROR":
      return "Hugging Face authentication needed";
    case "RATE_LIMITED":
      return "Please pause briefly";
    case "QUEUE_TIMEOUT":
      return "Try-on queue timed out";
    case "SERVICE_UNAVAILABLE":
      return "Service temporarily unavailable";
    case "INVALID_IMAGE":
      return "Check your photo file";
    default:
      return "Could not complete try-on";
  }
}

export function TryOnStudio({
  consent,
  personPhoto,
  garmentPhoto,
  selectedSampleId,
  fitArea,
  photoType,
  classifyingGarment,
  occasion,
  customOccasion,
  checkingPhoto,
  photoCheck,
  photoCheckError,
  stage,
  liveStatus,
  error,
  errorCode,
  result,
  refreshingCritique,
  critiqueError,
  savingLook,
  pendingMixTitle,
  onRequestConsent,
  onSelectPersonFile,
  onCapturePersonAsset,
  onClearPersonPhoto,
  onRetryPhotoCheck,
  onUseStudioModel,
  onSelectGarmentFile,
  onCaptureGarmentAsset,
  onClearGarmentPhoto,
  onUseSampleGarment,
  onFitAreaChange,
  onPhotoTypeChange,
  onOccasionChange,
  onCustomOccasionChange,
  onRunTryOn,
  onCancelTryOn,
  onRefreshCritique,
  onSaveLook,
  onTryAnotherGarment,
  onResetSession,
  onOpenWardrobe,
  onOpenPrivacy,
  onDismissError,
  onResumePendingMix,
}: TryOnStudioProps) {
  const personFileRef = useRef<HTMLInputElement | null>(null);
  const personCameraRef = useRef<HTMLInputElement | null>(null);
  const garmentFileRef = useRef<HTMLInputElement | null>(null);
  const garmentCameraRef = useRef<HTMLInputElement | null>(null);

  const [dragTarget, setDragTarget] = useState<"person" | "garment" | null>(null);
  const [cameraTarget, setCameraTarget] = useState<"person" | "garment" | null>(null);
  const [useBlendedFace, setUseBlendedFace] = useState(true);
  const [comparePos, setComparePos] = useState(100);
  const [elapsedSec, setElapsedSec] = useState(0);

  const isBusy = stage !== "idle";
  const isCustomOccasion = occasion === "Custom";
  const resolvedOccasion =
    isCustomOccasion ? customOccasion.trim() || "Custom occasion" : occasion;
  const activeFitLabel =
    FIT_AREA_OPTIONS.find((opt) => opt.value === fitArea)?.label ?? "Top / outerwear";

  useEffect(() => {
    setComparePos(100);
    setUseBlendedFace(true);
  }, [result?.compositedResultUrl, result?.rawResultUrl]);

  useEffect(() => {
    if (!isBusy) {
      setElapsedSec(0);
      return;
    }
    const started = Date.now();
    const timer = window.setInterval(() => {
      setElapsedSec(Math.floor((Date.now() - started) / 1000));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [isBusy]);

  const openFilePicker = (target: "person" | "garment") => {
    if (isBusy) return;
    onRequestConsent(() => {
      if (target === "person") personFileRef.current?.click();
      else garmentFileRef.current?.click();
    });
  };

  const openCamera = (target: "person" | "garment") => {
    if (isBusy) return;
    onRequestConsent(() => {
      if (isCoarseTouchDevice()) {
        if (target === "person") personCameraRef.current?.click();
        else garmentCameraRef.current?.click();
      } else {
        setCameraTarget(target);
      }
    });
  };

  const handleFileChange = (
    event: ChangeEvent<HTMLInputElement>,
    target: "person" | "garment",
  ) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    onRequestConsent(() => {
      if (target === "person") onSelectPersonFile(file);
      else onSelectGarmentFile(file);
    });
  };

  const handleDrop = (
    event: DragEvent<HTMLDivElement>,
    target: "person" | "garment",
  ) => {
    event.preventDefault();
    setDragTarget(null);
    if (isBusy) return;
    const file = event.dataTransfer.files?.[0];
    if (!file) return;
    onRequestConsent(() => {
      if (target === "person") onSelectPersonFile(file);
      else onSelectGarmentFile(file);
    });
  };

  const activeResultUrl =
    result && result.faceCompositeApplied && useBlendedFace
      ? result.compositedResultUrl
      : result?.rawResultUrl ?? "";

  const canRunTryOn =
    Boolean(personPhoto) &&
    Boolean(garmentPhoto) &&
    !isBusy &&
    !checkingPhoto &&
    photoCheck?.approved !== false &&
    (!isCustomOccasion || customOccasion.trim().length > 0);

  return (
    <div className="veste-container pt-4 pb-12 sm:pt-6 md:pt-8 md:pb-16 xl:pt-10 xl:pb-20">
      {/* Gallery / desktop file-browser inputs (no capture attribute so OS shows library + files) */}
      <input
        ref={personFileRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,image/heic,image/heif,image/*"
        onChange={(e) => handleFileChange(e, "person")}
        className="sr-only"
        aria-label="Choose head-to-toe photo from gallery or files"
      />
      <input
        ref={garmentFileRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,image/heic,image/heif,image/*"
        onChange={(e) => handleFileChange(e, "garment")}
        className="sr-only"
        aria-label="Choose garment image from gallery or files"
      />

      {/* Native phone camera inputs */}
      <input
        ref={personCameraRef}
        type="file"
        accept="image/*"
        capture="environment"
        onChange={(e) => handleFileChange(e, "person")}
        className="sr-only"
        aria-label="Take head-to-toe photo with phone camera"
      />
      <input
        ref={garmentCameraRef}
        type="file"
        accept="image/*"
        capture="environment"
        onChange={(e) => handleFileChange(e, "garment")}
        className="sr-only"
        aria-label="Photograph garment with phone camera"
      />

      {pendingMixTitle && !result && (
        <div className="mb-6 flex flex-col items-start justify-between gap-3 border border-[rgba(17,17,19,0.16)] bg-[#FFFFFF] px-4 py-3.5 text-sm sm:flex-row sm:items-center">
          <span className="text-[#111113]">
            Add a verified head-to-toe photo to try on{" "}
            <span className="font-medium">{pendingMixTitle}</span>.
          </span>
          {personPhoto && photoCheck?.approved && (
            <button
              type="button"
              disabled={isBusy}
              onClick={onResumePendingMix}
              className="min-h-[44px] bg-[#111113] px-4 py-2 text-xs font-medium text-[#FFFFFF] hover:bg-[#27272A] whitespace-nowrap shrink-0"
            >
              Generate pairing
            </button>
          )}
        </div>
      )}

      {/* Single column on mobile phones; spacious 2-column split on tablets, laptops, and desktops */}
      <div className="grid grid-cols-1 items-start gap-7 md:grid-cols-12 md:gap-8 lg:gap-12 xl:gap-16">
        {/* Dominant visual anchor: large responsive try-on stage */}
        <div className="veste-stage-sticky md:col-span-6 xl:col-span-7">
          <div className="veste-stage-frame relative overflow-hidden border border-[rgba(17,17,19,0.09)] bg-[#EFEFED]">
            {result && !isBusy ? (
              <CompareSlider
                beforeSrc={result.originalPhotoUrl}
                afterSrc={activeResultUrl}
                beforeLabel="Original"
                afterLabel={
                  result.faceCompositeApplied && !useBlendedFace
                    ? "Raw render"
                    : "Try-on"
                }
                position={comparePos}
                onPositionChange={setComparePos}
              />
            ) : personPhoto ? (
              <>
                <SafeImage
                  src={personPhoto.dataUrl}
                  alt="Uploaded head-to-toe photo"
                  className={`h-full w-full object-contain transition-opacity duration-300 ${
                    isBusy ? "opacity-55" : "opacity-100"
                  }`}
                />
                {garmentPhoto && !isBusy && (
                  <div className="absolute right-3 bottom-3 h-24 w-[72px] overflow-hidden border border-[rgba(17,17,19,0.18)] bg-[#FFFFFF] shadow-sm sm:right-4 sm:bottom-4 sm:h-28 sm:w-[84px] lg:h-32 lg:w-24">
                    <SafeImage
                      src={garmentPhoto.dataUrl}
                      alt="Selected garment overlay preview"
                      className="h-full w-full object-cover"
                    />
                  </div>
                )}
              </>
            ) : (
              <div className="relative h-full w-full">
                <SafeImage
                  src={EDITORIAL_MODEL_SAMPLE.imageUrl}
                  alt="Example head-to-toe studio portrait with clear lighting and full body visible"
                  className="h-full w-full object-cover object-top"
                />
                {garmentPhoto && !isBusy && (
                  <div className="absolute top-3.5 right-3.5 h-24 w-[72px] overflow-hidden border border-[rgba(17,17,19,0.2)] bg-[#FFFFFF] shadow-sm sm:h-28 sm:w-[84px]">
                    <SafeImage
                      src={garmentPhoto.dataUrl}
                      alt="Selected garment preview"
                      className="h-full w-full object-cover"
                    />
                  </div>
                )}
                <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/75 via-black/30 to-transparent px-5 pt-20 pb-5 text-white sm:px-7 sm:pb-7">
                  <p className="font-editorial text-2xl leading-tight font-medium sm:text-3xl lg:text-[34px]">
                    Full-body fit, original face intact.
                  </p>
                  <p className="mt-1.5 max-w-md text-[13px] leading-snug text-white/85 sm:text-sm">
                    Upload from your gallery, files, or camera in soft daylight with head and shoes visible.
                  </p>
                </div>
              </div>
            )}

            {/* Real-time streaming progress & cancel control anchored inside portrait stage */}
            {isBusy && (
              <div
                role="status"
                aria-live="polite"
                className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-[#111113]/92 via-[#111113]/76 to-transparent px-5 pt-20 pb-5 text-white sm:px-7 sm:pb-6"
              >
                <div className="flex items-center justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-2.5 text-sm font-medium">
                    <Loader2 className="h-4 w-4 shrink-0 animate-spin" aria-hidden="true" />
                    <span className="truncate">{STAGE_COPY[stage].step}</span>
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    {elapsedSec > 0 && (
                      <span className="text-xs tabular-nums text-white/75">
                        {elapsedSec}s
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={onCancelTryOn}
                      className="min-h-[36px] border border-white/35 px-3 text-xs font-medium text-white transition-colors hover:bg-white hover:text-[#111113] whitespace-nowrap"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-white/85">
                  {liveStatus || STAGE_COPY[stage].detail}
                </p>
                <div className="mt-3.5 h-0.5 w-full overflow-hidden bg-white/25">
                  <div
                    className={`h-full bg-white transition-all duration-500 ease-out ${STAGE_COPY[stage].progressClass}`}
                  />
                </div>
              </div>
            )}
          </div>

          {/* Dynamic live pairing line while configuring before generation */}
          {!result && !isBusy && (personPhoto || garmentPhoto) && (
            <div className="mt-2.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs text-[#66666D]">
              <p className="min-w-0 truncate">
                <span className="font-medium text-[#111113]">
                  {garmentPhoto ? garmentPhoto.name || "Garment selected" : "No garment chosen yet"}
                </span>
                {garmentPhoto && (
                  <>
                    <span aria-hidden="true"> · </span>
                    <span>{activeFitLabel}</span>
                  </>
                )}
                <span aria-hidden="true"> · </span>
                <span>{resolvedOccasion}</span>
              </p>
              {personPhoto && garmentPhoto && photoCheck?.approved && (
                <span className="text-[#1E3A34] font-medium whitespace-nowrap shrink-0">
                  Ready to try on
                </span>
              )}
            </div>
          )}

          {/* Completed portrait inspection controls (touch-friendly segmented compare + utilities) */}
          {result && !isBusy && (
            <div className="mt-3 flex flex-col gap-2.5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
              <div
                role="group"
                aria-label="Quick compare view"
                className="inline-flex w-full border border-[rgba(17,17,19,0.14)] bg-[#FFFFFF] sm:w-auto"
              >
                {[
                  { label: "Try-on", value: 100 },
                  { label: "Split", value: 50 },
                  { label: "Original", value: 0 },
                ].map((preset) => {
                  const active = Math.abs(comparePos - preset.value) <= 6;
                  return (
                    <button
                      key={preset.label}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setComparePos(preset.value)}
                      className={`min-h-[42px] flex-1 px-3.5 text-xs font-medium transition-colors sm:flex-none whitespace-nowrap ${
                        active
                          ? "bg-[#111113] text-[#FFFFFF]"
                          : "text-[#4A4A50] hover:text-[#111113]"
                      }`}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-[13px] text-[#4A4A50] sm:justify-end">
                <button
                  type="button"
                  onClick={() =>
                    downloadDataUrl(
                      activeResultUrl,
                      `veste-tryon-${Date.now()}.jpg`,
                    )
                  }
                  className="inline-flex min-h-[44px] items-center gap-1.5 font-medium text-[#111113] transition-opacity hover:opacity-70 whitespace-nowrap shrink-0"
                >
                  <Download className="h-4 w-4 stroke-[1.6]" aria-hidden="true" />
                  <span>Download</span>
                </button>

                {result.faceCompositeApplied && (
                  <button
                    type="button"
                    aria-pressed={useBlendedFace}
                    onClick={() => setUseBlendedFace((prev) => !prev)}
                    className="inline-flex min-h-[44px] items-center gap-1.5 transition-colors hover:text-[#111113] whitespace-nowrap shrink-0"
                  >
                    {useBlendedFace ? (
                      <Eye className="h-4 w-4 stroke-[1.6]" aria-hidden="true" />
                    ) : (
                      <EyeOff className="h-4 w-4 stroke-[1.6]" aria-hidden="true" />
                    )}
                    <span>Face blend: {useBlendedFace ? "On" : "Off"}</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={onResetSession}
                  className="inline-flex min-h-[44px] items-center gap-1.5 text-[#66666D] transition-colors hover:text-[#111113] whitespace-nowrap shrink-0"
                >
                  <RotateCcw className="h-3.5 w-3.5 stroke-[1.7]" aria-hidden="true" />
                  <span>Start over</span>
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Right column (stacks cleanly beneath stage on mobile): setup controls OR styling critique */}
        <div className="min-w-0 md:col-span-6 xl:col-span-5 xl:pt-1">
          {result && !isBusy ? (
            <TryOnResultPanel
              result={result}
              saving={savingLook}
              refreshingCritique={refreshingCritique}
              critiqueError={critiqueError}
              onRefreshCritique={onRefreshCritique}
              onSaveLook={onSaveLook}
              onTryAnother={onTryAnotherGarment}
              onOpenWardrobe={onOpenWardrobe}
            />
          ) : (
            <div className="flex flex-col">
              <h1 className="text-[clamp(2.1rem,3.6vw,3.25rem)] leading-[1.04] font-medium tracking-[-0.015em] text-[#111113] [text-wrap:balance]">
                Try it on before you wear it.
              </h1>
              <p className="mt-2.5 max-w-lg text-[15px] leading-relaxed text-[#4A4A50]">
                Upload a head-to-toe photo and any garment. Powered by free hosted open-source virtual try-on models with local face-and-hair blending.
              </p>

              {/* Step 01: Full-body photo (gallery/file + camera + drag-and-drop) */}
              <section className="mt-7 border-t border-[rgba(17,17,19,0.1)] pt-5">
                <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                  <h2 className="font-sans text-sm font-semibold text-[#111113]">
                    01. Your photo
                  </h2>
                  <span className="text-xs text-[#66666D]">
                    One adult · Full body · Clear
                  </span>
                </div>

                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragTarget("person");
                  }}
                  onDragLeave={() => setDragTarget(null)}
                  onDrop={(e) => handleDrop(e, "person")}
                  className={`mt-3 border p-3.5 transition-colors sm:p-4 ${
                    dragTarget === "person"
                      ? "border-[#111113] bg-[#EFEFED]"
                      : "border-[rgba(17,17,19,0.14)] bg-[#FFFFFF]"
                  }`}
                >
                  {personPhoto ? (
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex min-w-0 items-center gap-3">
                        <div className="h-14 w-11 shrink-0 overflow-hidden bg-[#EFEFED]">
                          <SafeImage
                            src={personPhoto.dataUrl}
                            alt="Selected person thumbnail"
                            className="h-full w-full object-cover"
                          />
                        </div>
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium text-[#111113]">
                            {personPhoto.name || "Full-body photo"}
                          </p>
                          <p className="mt-0.5 text-xs tabular-nums text-[#66666D]">
                            {personPhoto.width} × {personPhoto.height}
                          </p>
                        </div>
                      </div>
                      <div className="flex items-center gap-0.5 shrink-0">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => openFilePicker("person")}
                          className="min-h-[44px] px-2.5 text-[13px] font-medium text-[#111113] underline-offset-4 hover:underline disabled:opacity-40 whitespace-nowrap"
                        >
                          Replace
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => openCamera("person")}
                          aria-label="Retake photo with camera"
                          className="flex h-11 w-11 items-center justify-center text-[#4A4A50] transition-colors hover:text-[#111113] disabled:opacity-40"
                        >
                          <Camera className="h-4 w-4 stroke-[1.7]" aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={onClearPersonPhoto}
                          aria-label="Remove uploaded photo"
                          className="flex h-11 w-11 items-center justify-center text-[#66666D] transition-colors hover:text-[#111113] disabled:opacity-40"
                        >
                          <X className="h-4 w-4 stroke-[1.7]" aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div>
                      <div className="flex items-center gap-3">
                        <UserRound
                          className="h-5 w-5 shrink-0 stroke-[1.5] text-[#4A4A50]"
                          aria-hidden="true"
                        />
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-[#111113]">
                            Add head-to-toe photo
                          </p>
                          <p className="text-xs text-[#66666D]">
                            Drop an image here, pick from gallery, or use your camera
                          </p>
                        </div>
                      </div>
                      <div className="mt-3.5 grid grid-cols-2 gap-2 sm:gap-2.5">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => openFilePicker("person")}
                          className="inline-flex min-h-[44px] min-w-0 items-center justify-center gap-1.5 border border-[rgba(17,17,19,0.2)] bg-[#F8F8F7] px-2.5 text-xs font-medium text-[#111113] transition-colors hover:border-[#111113] hover:bg-[#EFEFED] disabled:opacity-40 sm:gap-2 sm:px-3 sm:text-[13px] whitespace-nowrap"
                        >
                          <Upload className="h-4 w-4 shrink-0 stroke-[1.6]" aria-hidden="true" />
                          <span>Choose photo</span>
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => openCamera("person")}
                          className="inline-flex min-h-[44px] min-w-0 items-center justify-center gap-1.5 border border-[rgba(17,17,19,0.2)] bg-[#FFFFFF] px-2.5 text-xs font-medium text-[#111113] transition-colors hover:border-[#111113] hover:bg-[#EFEFED] disabled:opacity-40 sm:gap-2 sm:px-3 sm:text-[13px] whitespace-nowrap"
                        >
                          <Camera className="h-4 w-4 shrink-0 stroke-[1.6]" aria-hidden="true" />
                          <span>Take photo</span>
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                {!personPhoto && (
                  <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-[#66666D]">
                    <span>Testing without a photo handy?</span>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => onRequestConsent(onUseStudioModel)}
                      className="min-h-[40px] font-medium text-[#111113] underline underline-offset-4 transition-opacity hover:opacity-70 whitespace-nowrap"
                    >
                      Use studio reference
                    </button>
                  </div>
                )}

                {checkingPhoto && (
                  <div
                    role="status"
                    aria-live="polite"
                    className="mt-3 flex items-center gap-2.5 text-[13px] text-[#4A4A50]"
                  >
                    <Loader2 className="h-4 w-4 shrink-0 animate-spin text-[#111113]" aria-hidden="true" />
                    <span>Checking that one adult is clearly visible head to toe...</span>
                  </div>
                )}

                {!checkingPhoto && photoCheck && photoCheck.approved && (
                  <div className="mt-3 flex items-start gap-2.5 border border-[#1E3A34]/25 bg-[#FFFFFF] px-3.5 py-2.5 text-[13px] text-[#1E3A34]">
                    <Check className="mt-0.5 h-4 w-4 shrink-0 stroke-[2]" aria-hidden="true" />
                    <span>{photoCheck.summary}</span>
                  </div>
                )}

                {!checkingPhoto && photoCheck && !photoCheck.approved && (
                  <div
                    role="alert"
                    className="mt-3 border border-[#8C2D2D]/35 bg-[#FFFFFF] p-4"
                  >
                    <div className="flex items-start gap-2.5 text-[#8C2D2D]">
                      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 stroke-[1.9]" aria-hidden="true" />
                      <div>
                        <p className="text-[13px] font-semibold">
                          Photo needs an adjustment
                        </p>
                        <p className="mt-0.5 text-[13px] leading-snug text-[#4A4A50]">
                          {photoCheck.summary}
                        </p>
                      </div>
                    </div>

                    <div className="mt-3 grid grid-cols-1 gap-y-1.5 border-t border-[rgba(17,17,19,0.08)] pt-3 text-xs sm:grid-cols-2 sm:gap-x-4">
                      {[
                        { ok: photoCheck.checks.singlePerson, label: "One person" },
                        { ok: photoCheck.checks.appearsAdult, label: "Adult subject" },
                        { ok: photoCheck.checks.fullBodyVisible, label: "Head to toe visible" },
                        { ok: photoCheck.checks.clearQuality, label: "Clear light & focus" },
                      ].map((row) => (
                        <div
                          key={row.label}
                          className={`flex items-center gap-1.5 ${
                            row.ok ? "text-[#1E3A34]" : "font-medium text-[#8C2D2D]"
                          }`}
                        >
                          {row.ok ? (
                            <Check className="h-3.5 w-3.5 shrink-0 stroke-[2]" aria-hidden="true" />
                          ) : (
                            <X className="h-3.5 w-3.5 shrink-0 stroke-[2]" aria-hidden="true" />
                          )}
                          <span>{row.label}</span>
                        </div>
                      ))}
                    </div>

                    {photoCheck.fixes.length > 0 && (
                      <ul className="mt-3 list-disc space-y-1 pl-5 text-[13px] leading-snug text-[#111113]">
                        {photoCheck.fixes.map((fix) => (
                          <li key={fix}>{fix}</li>
                        ))}
                      </ul>
                    )}

                    <div className="mt-3.5 flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => openFilePicker("person")}
                        className="min-h-[42px] border border-[#111113] px-4 py-1.5 text-xs font-medium text-[#111113] transition-colors hover:bg-[#111113] hover:text-[#FFFFFF] whitespace-nowrap"
                      >
                        Choose another photo
                      </button>
                      <button
                        type="button"
                        onClick={() => openCamera("person")}
                        className="min-h-[42px] border border-[rgba(17,17,19,0.2)] px-4 py-1.5 text-xs font-medium text-[#111113] transition-colors hover:bg-[#EFEFED] whitespace-nowrap"
                      >
                        Retake with camera
                      </button>
                    </div>
                  </div>
                )}

                {!checkingPhoto && photoCheckError && (
                  <div
                    role="alert"
                    className="mt-3 flex flex-wrap items-start justify-between gap-3 border border-[#8C2D2D]/35 bg-[#FFFFFF] px-3.5 py-3 text-[13px]"
                  >
                    <div className="flex min-w-0 flex-1 items-start gap-2 text-[#8C2D2D]">
                      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 stroke-[1.9]" aria-hidden="true" />
                      <span className="leading-snug text-[#111113]">{photoCheckError}</span>
                    </div>
                    <button
                      type="button"
                      onClick={onRetryPhotoCheck}
                      className="min-h-[40px] text-xs font-medium text-[#111113] underline underline-offset-4 hover:opacity-70 whitespace-nowrap shrink-0"
                    >
                      Retry check
                    </button>
                  </div>
                )}
              </section>

              {/* Step 02: Garment image (gallery/file + camera + samples + dynamic fit options) */}
              <section className="mt-6 border-t border-[rgba(17,17,19,0.1)] pt-5">
                <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                  <h2 className="font-sans text-sm font-semibold text-[#111113]">
                    02. Garment
                  </h2>
                  <span className="text-xs text-[#66666D]">
                    Flat-lay, hanger, or product shot
                  </span>
                </div>

                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragTarget("garment");
                  }}
                  onDragLeave={() => setDragTarget(null)}
                  onDrop={(e) => handleDrop(e, "garment")}
                  className={`mt-3 border p-3.5 transition-colors sm:p-4 ${
                    dragTarget === "garment"
                      ? "border-[#111113] bg-[#EFEFED]"
                      : "border-[rgba(17,17,19,0.14)] bg-[#FFFFFF]"
                  }`}
                >
                  {garmentPhoto ? (
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex min-w-0 items-center gap-3">
                        <div className="h-14 w-11 shrink-0 overflow-hidden bg-[#EFEFED]">
                          <SafeImage
                            src={garmentPhoto.dataUrl}
                            alt="Selected garment thumbnail"
                            className="h-full w-full object-cover"
                          />
                        </div>
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium text-[#111113]">
                            {garmentPhoto.name || "Garment image"}
                          </p>
                          <p className="mt-0.5 text-xs text-[#66666D]">
                            {classifyingGarment
                              ? "Detecting garment category..."
                              : `${activeFitLabel} · ${photoType === "model" ? "On model" : "Product shot"}`}
                          </p>
                        </div>
                      </div>
                      <div className="flex items-center gap-0.5 shrink-0">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => openFilePicker("garment")}
                          className="min-h-[44px] px-2.5 text-[13px] font-medium text-[#111113] underline-offset-4 hover:underline disabled:opacity-40 whitespace-nowrap"
                        >
                          Replace
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => openCamera("garment")}
                          aria-label="Photograph garment with camera"
                          className="flex h-11 w-11 items-center justify-center text-[#4A4A50] transition-colors hover:text-[#111113] disabled:opacity-40"
                        >
                          <Camera className="h-4 w-4 stroke-[1.7]" aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={onClearGarmentPhoto}
                          aria-label="Remove garment photo"
                          className="flex h-11 w-11 items-center justify-center text-[#66666D] transition-colors hover:text-[#111113] disabled:opacity-40"
                        >
                          <X className="h-4 w-4 stroke-[1.7]" aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div>
                      <div className="flex items-center gap-3">
                        <Shirt
                          className="h-5 w-5 shrink-0 stroke-[1.5] text-[#4A4A50]"
                          aria-hidden="true"
                        />
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-[#111113]">
                            Add garment image
                          </p>
                          <p className="text-xs text-[#66666D]">
                            Top, jacket, trousers, skirt, dress, or jumpsuit
                          </p>
                        </div>
                      </div>
                      <div className="mt-3.5 grid grid-cols-2 gap-2 sm:gap-2.5">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => openFilePicker("garment")}
                          className="inline-flex min-h-[44px] min-w-0 items-center justify-center gap-1.5 border border-[rgba(17,17,19,0.2)] bg-[#F8F8F7] px-2.5 text-xs font-medium text-[#111113] transition-colors hover:border-[#111113] hover:bg-[#EFEFED] disabled:opacity-40 sm:gap-2 sm:px-3 sm:text-[13px] whitespace-nowrap"
                        >
                          <Upload className="h-4 w-4 shrink-0 stroke-[1.6]" aria-hidden="true" />
                          <span>Choose photo</span>
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => openCamera("garment")}
                          className="inline-flex min-h-[44px] min-w-0 items-center justify-center gap-1.5 border border-[rgba(17,17,19,0.2)] bg-[#FFFFFF] px-2.5 text-xs font-medium text-[#111113] transition-colors hover:border-[#111113] hover:bg-[#EFEFED] disabled:opacity-40 sm:gap-2 sm:px-3 sm:text-[13px] whitespace-nowrap"
                        >
                          <Camera className="h-4 w-4 shrink-0 stroke-[1.6]" aria-hidden="true" />
                          <span>Take photo</span>
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                {/* Dynamic garment fit controls once a garment is chosen */}
                {garmentPhoto && (
                  <div className="mt-3.5 space-y-3">
                    <div>
                      <p className="text-xs font-medium text-[#4A4A50]">Garment area</p>
                      <div
                        role="group"
                        aria-label="Garment fit area"
                        className="mt-1.5 flex flex-wrap gap-1.5"
                      >
                        {FIT_AREA_OPTIONS.map((opt) => {
                          const active = fitArea === opt.value;
                          return (
                            <button
                              key={opt.value}
                              type="button"
                              aria-pressed={active}
                              disabled={isBusy}
                              onClick={() => onFitAreaChange(opt.value)}
                              className={`min-h-[40px] border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 disabled:opacity-40 ${
                                active
                                  ? "border-[#111113] bg-[#111113] text-[#FFFFFF]"
                                  : "border-[rgba(17,17,19,0.16)] bg-[#FFFFFF] text-[#111113] hover:border-[#111113]"
                              }`}
                            >
                              {opt.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div>
                      <p className="text-xs font-medium text-[#4A4A50]">Garment photo style</p>
                      <div
                        role="group"
                        aria-label="Garment photo style"
                        className="mt-1.5 flex flex-wrap gap-1.5"
                      >
                        {PHOTO_TYPE_OPTIONS.map((opt) => {
                          const active = photoType === opt.value;
                          return (
                            <button
                              key={opt.value}
                              type="button"
                              aria-pressed={active}
                              disabled={isBusy}
                              onClick={() => onPhotoTypeChange(opt.value)}
                              className={`min-h-[40px] border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 disabled:opacity-40 ${
                                active
                                  ? "border-[#111113] bg-[#111113] text-[#FFFFFF]"
                                  : "border-[rgba(17,17,19,0.16)] bg-[#FFFFFF] text-[#111113] hover:border-[#111113]"
                              }`}
                            >
                              {opt.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                )}

                {/* Quick studio sample garments */}
                <div className="mt-4">
                  <p className="text-xs text-[#66666D]">Or try a studio sample</p>
                  <div className="mt-2 grid grid-cols-3 gap-2.5 sm:gap-3">
                    {STUDIO_GARMENT_SAMPLES.map((sample) => {
                      const active = selectedSampleId === sample.id;
                      return (
                        <button
                          key={sample.id}
                          type="button"
                          aria-pressed={active}
                          disabled={isBusy}
                          onClick={() =>
                            onRequestConsent(() => onUseSampleGarment(sample))
                          }
                          className={`group min-w-0 text-left transition-opacity disabled:opacity-40 ${
                            active ? "opacity-100" : "opacity-90 hover:opacity-100"
                          }`}
                        >
                          <div
                            className={`aspect-[3/4] w-full overflow-hidden border bg-[#EFEFED] transition-colors ${
                              active
                                ? "border-[#111113] ring-1 ring-[#111113]"
                                : "border-[rgba(17,17,19,0.1)] group-hover:border-[rgba(17,17,19,0.3)]"
                            }`}
                          >
                            <SafeImage
                              src={sample.imageUrl}
                              alt={sample.title}
                              className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.02]"
                            />
                          </div>
                          <span className="mt-1.5 block truncate text-xs font-medium text-[#111113]">
                            {sample.title}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </section>

              {/* Step 03: Occasion */}
              <section className="mt-6 border-t border-[rgba(17,17,19,0.1)] pt-5">
                <h2 className="font-sans text-sm font-semibold text-[#111113]">
                  03. Occasion
                </h2>
                <div
                  role="group"
                  aria-label="Choose an occasion"
                  className="mt-3 flex flex-wrap gap-2"
                >
                  {[...OCCASION_OPTIONS, "Custom"].map((option) => {
                    const selected = occasion === option;
                    return (
                      <button
                        key={option}
                        type="button"
                        aria-pressed={selected}
                        disabled={isBusy}
                        onClick={() => onOccasionChange(option)}
                        className={`min-h-[42px] border px-3.5 py-2 text-[13px] font-medium transition-colors whitespace-nowrap shrink-0 disabled:opacity-40 ${
                          selected
                            ? "border-[#111113] bg-[#111113] text-[#FFFFFF]"
                            : "border-[rgba(17,17,19,0.16)] bg-[#FFFFFF] text-[#111113] hover:border-[#111113]"
                        }`}
                      >
                        {option}
                      </button>
                    );
                  })}
                </div>

                {isCustomOccasion && (
                  <input
                    type="text"
                    maxLength={60}
                    value={customOccasion}
                    onChange={(e) => onCustomOccasionChange(e.target.value)}
                    placeholder="Enter occasion, e.g. Gallery opening"
                    aria-label="Custom occasion"
                    className="mt-3 h-11 w-full border border-[rgba(17,17,19,0.2)] bg-[#FFFFFF] px-3.5 text-sm text-[#111113] placeholder:text-[#66666D] focus:border-[#111113] focus:outline-none"
                  />
                )}
              </section>

              {/* Honest error display with retry guidance for rate limits / busy GPUs */}
              {error && (
                <div
                  role="alert"
                  className="mt-6 border border-[#8C2D2D]/40 bg-[#FFFFFF] p-4 text-[13px]"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex min-w-0 items-start gap-2.5">
                      <AlertCircle
                        className="mt-0.5 h-4 w-4 shrink-0 stroke-[1.9] text-[#8C2D2D]"
                        aria-hidden="true"
                      />
                      <div className="min-w-0">
                        <p className="font-semibold text-[#8C2D2D]">
                          {errorHeading(errorCode)}
                        </p>
                        <p className="mt-1 leading-relaxed text-[#111113]">
                          {error}
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={onDismissError}
                      aria-label="Dismiss error"
                      className="-mt-1 -mr-1.5 flex h-10 w-10 shrink-0 items-center justify-center text-[#66666D] hover:text-[#111113]"
                    >
                      <X className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>
                  {canRunTryOn && errorCode !== "INVALID_IMAGE" && (
                    <button
                      type="button"
                      onClick={onRunTryOn}
                      className="mt-3 min-h-[40px] border border-[#111113] px-4 text-xs font-medium text-[#111113] transition-colors hover:bg-[#111113] hover:text-[#FFFFFF] whitespace-nowrap"
                    >
                      Try again
                    </button>
                  )}
                </div>
              )}

              {/* Primary CTA */}
              <div className="mt-7">
                {isBusy ? (
                  <button
                    type="button"
                    onClick={onCancelTryOn}
                    className="flex min-h-[50px] w-full items-center justify-center gap-2 border border-[#111113] bg-[#FFFFFF] px-4 py-3.5 text-sm font-medium text-[#111113] transition-colors hover:bg-[#EFEFED] sm:px-6"
                  >
                    <Loader2 className="h-4 w-4 shrink-0 animate-spin" aria-hidden="true" />
                    <span className="truncate">{STAGE_COPY[stage].step} — tap to cancel</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={!canRunTryOn}
                    onClick={onRunTryOn}
                    className="flex min-h-[50px] w-full items-center justify-center gap-2 bg-[#111113] px-6 py-3.5 text-sm font-medium text-[#FFFFFF] transition-colors hover:bg-[#27272A] active:scale-[0.995] disabled:cursor-not-allowed disabled:bg-[#111113]/25 whitespace-nowrap"
                  >
                    <span>Try on garment</span>
                  </button>
                )}

                <p className="mt-3 text-center text-xs leading-relaxed text-[#66666D]">
                  {consent?.accepted ? (
                    <>
                      Upload consent granted · Free open-source try-on ·{" "}
                      <button
                        type="button"
                        onClick={onOpenPrivacy}
                        className="text-[#111113] underline underline-offset-4 hover:opacity-70"
                      >
                        Privacy controls
                      </button>
                    </>
                  ) : (
                    <>
                      We ask for your consent before uploading or opening the camera.{" "}
                      <button
                        type="button"
                        onClick={onOpenPrivacy}
                        className="text-[#111113] underline underline-offset-4 hover:opacity-70"
                      >
                        Learn more
                      </button>
                    </>
                  )}
                </p>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* In-app webcam / live camera modal (for laptops, desktops, and tablets) */}
      <CameraCaptureModal
        open={cameraTarget !== null}
        target={cameraTarget ?? "person"}
        onCapture={(asset) => {
          const target = cameraTarget;
          setCameraTarget(null);
          if (target === "person") onCapturePersonAsset(asset);
          else if (target === "garment") onCaptureGarmentAsset(asset);
        }}
        onFallbackToFile={() => {
          const target = cameraTarget ?? "person";
          if (target === "person") personFileRef.current?.click();
          else garmentFileRef.current?.click();
        }}
        onClose={() => setCameraTarget(null)}
      />
    </div>
  );
}
