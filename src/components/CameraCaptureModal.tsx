import { useCallback, useEffect, useRef, useState } from "react";
import { AlertCircle, Camera, RefreshCw, Timer, Upload, X } from "lucide-react";
import type { ImageAsset } from "../types";

interface CameraCaptureModalProps {
  open: boolean;
  target: "person" | "garment";
  onCapture: (asset: ImageAsset) => void;
  onFallbackToFile: () => void;
  onClose: () => void;
}

const TIMER_STEPS = [0, 3, 5] as const;

export function CameraCaptureModal({
  open,
  target,
  onCapture,
  onFallbackToFile,
  onClose,
}: CameraCaptureModalProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const countdownTimerRef = useRef<number | null>(null);

  const [facingMode, setFacingMode] = useState<"user" | "environment">(
    target === "garment" ? "environment" : "user",
  );
  const [ready, setReady] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [timerSeconds, setTimerSeconds] = useState<(typeof TIMER_STEPS)[number]>(
    target === "person" ? 3 : 0,
  );
  const [countdown, setCountdown] = useState<number | null>(null);

  const stopStream = useCallback(() => {
    if (countdownTimerRef.current !== null) {
      window.clearInterval(countdownTimerRef.current);
      countdownTimerRef.current = null;
    }
    setCountdown(null);
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  useEffect(() => {
    if (!open) {
      stopStream();
      return;
    }
    setFacingMode(target === "garment" ? "environment" : "user");
    setTimerSeconds(target === "person" ? 3 : 0);
  }, [open, target, stopStream]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;

    const startCamera = async () => {
      stopStream();
      setReady(false);
      setCameraError(null);

      if (
        typeof navigator === "undefined" ||
        !navigator.mediaDevices ||
        typeof navigator.mediaDevices.getUserMedia !== "function"
      ) {
        setCameraError(
          "Live camera preview is not supported in this browser. Choose a photo from your device instead.",
        );
        return;
      }

      try {
        let stream: MediaStream;
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            video: {
              facingMode: { ideal: facingMode },
              width: { ideal: 1280 },
              height: { ideal: 1600 },
            },
            audio: false,
          });
        } catch {
          stream = await navigator.mediaDevices.getUserMedia({
            video: true,
            audio: false,
          });
        }

        if (cancelled) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }

        streamRef.current = stream;
        const video = videoRef.current;
        if (video) {
          video.srcObject = stream;
          await video.play().catch(() => {});
          if (!cancelled) setReady(true);
        }
      } catch (err) {
        if (cancelled) return;
        const name = err instanceof DOMException ? err.name : "";
        if (name === "NotAllowedError" || name === "PermissionDeniedError") {
          setCameraError(
            "Camera access was blocked. Allow camera permission in your browser settings or upload an existing photo.",
          );
        } else if (name === "NotFoundError" || name === "DevicesNotFoundError") {
          setCameraError(
            "No camera was found on this device. Choose a photo from your library or files instead.",
          );
        } else {
          setCameraError(
            "Could not start the camera right now. You can upload an existing photo instead.",
          );
        }
      }
    };

    void startCamera();

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);

    return () => {
      cancelled = true;
      window.removeEventListener("keydown", onKeyDown);
      stopStream();
    };
  }, [open, facingMode, stopStream, onClose]);

  const captureFrameNow = useCallback(() => {
    const video = videoRef.current;
    if (!video || video.videoWidth === 0 || video.videoHeight === 0) return;

    const maxEdge = target === "person" ? 1152 : 1080;
    const longest = Math.max(video.videoWidth, video.videoHeight);
    const scale = longest > maxEdge ? maxEdge / longest : 1;
    const width = Math.max(1, Math.round(video.videoWidth * scale));
    const height = Math.max(1, Math.round(video.videoHeight * scale));

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    if (facingMode === "user") {
      ctx.translate(width, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(video, 0, 0, width, height);
    const dataUrl = canvas.toDataURL("image/jpeg", 0.9);
    const label =
      target === "person" ? "Camera portrait.jpg" : "Camera garment.jpg";

    stopStream();
    onCapture({ dataUrl, width, height, name: label });
  }, [facingMode, target, stopStream, onCapture]);

  const handleShutter = () => {
    if (!ready) return;
    if (countdown !== null) {
      if (countdownTimerRef.current !== null) {
        window.clearInterval(countdownTimerRef.current);
        countdownTimerRef.current = null;
      }
      setCountdown(null);
      return;
    }
    if (timerSeconds === 0) {
      captureFrameNow();
      return;
    }
    let remaining = timerSeconds;
    setCountdown(remaining);
    countdownTimerRef.current = window.setInterval(() => {
      remaining -= 1;
      if (remaining <= 0) {
        if (countdownTimerRef.current !== null) {
          window.clearInterval(countdownTimerRef.current);
          countdownTimerRef.current = null;
        }
        setCountdown(null);
        captureFrameNow();
      } else {
        setCountdown(remaining);
      }
    }, 1000);
  };

  const cycleTimer = () => {
    const idx = TIMER_STEPS.indexOf(timerSeconds);
    setTimerSeconds(TIMER_STEPS[(idx + 1) % TIMER_STEPS.length]);
  };

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#111113]/85 p-0 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-labelledby="camera-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex h-[100dvh] w-full flex-col bg-[#111113] text-[#FFFFFF] sm:h-auto sm:max-h-[92dvh] sm:max-w-lg sm:overflow-hidden sm:border sm:border-white/15">
        <div className="flex items-center justify-between gap-4 border-b border-white/12 px-5 py-3.5 pt-safe">
          <div>
            <h2 id="camera-modal-title" className="font-sans text-sm font-medium text-white">
              {target === "person" ? "Take head-to-toe photo" : "Photograph garment"}
            </h2>
            <p className="text-xs text-white/70">
              {target === "person"
                ? "Step back until head and shoes fit inside the frame."
                : "Center the piece on a plain surface with even light."}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close camera"
            className="-mr-2 flex h-11 w-11 shrink-0 items-center justify-center text-white/80 hover:text-white"
          >
            <X className="h-5 w-5 stroke-[1.6]" aria-hidden="true" />
          </button>
        </div>

        <div className="relative flex flex-1 items-center justify-center overflow-hidden bg-black sm:aspect-[3/4] sm:flex-none">
          {cameraError ? (
            <div className="max-w-sm px-6 text-center">
              <AlertCircle className="mx-auto h-7 w-7 stroke-[1.5] text-white/80" aria-hidden="true" />
              <p className="mt-3 text-sm leading-relaxed text-white/90">
                {cameraError}
              </p>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onFallbackToFile();
                }}
                className="mt-5 inline-flex min-h-[46px] items-center justify-center gap-2 bg-white px-5 py-2.5 text-sm font-medium text-[#111113] hover:bg-white/90 whitespace-nowrap"
              >
                <Upload className="h-4 w-4 stroke-[1.7]" aria-hidden="true" />
                <span>Choose from device</span>
              </button>
            </div>
          ) : (
            <>
              <video
                ref={videoRef}
                playsInline
                muted
                className={`h-full w-full object-cover ${
                  facingMode === "user" ? "-scale-x-100" : ""
                }`}
              />

              {/* Subtle framing guide lines for head-to-toe portraits */}
              {target === "person" && ready && (
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-6 border border-dashed border-white/30"
                />
              )}

              {countdown !== null && (
                <div
                  role="status"
                  aria-live="assertive"
                  className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/35"
                >
                  <span className="font-editorial text-8xl font-medium tabular-nums text-white">
                    {countdown}
                  </span>
                </div>
              )}

              {!ready && (
                <p className="absolute text-xs text-white/75">Starting camera...</p>
              )}
            </>
          )}
        </div>

        {!cameraError && (
          <div className="flex items-center justify-between gap-4 border-t border-white/12 px-5 py-4 pb-safe">
            <button
              type="button"
              onClick={cycleTimer}
              className="inline-flex min-h-[44px] min-w-[84px] items-center justify-center gap-1.5 border border-white/20 px-3 text-xs font-medium text-white transition-colors hover:border-white/50 whitespace-nowrap"
            >
              <Timer className="h-4 w-4 stroke-[1.6]" aria-hidden="true" />
              <span className="tabular-nums">
                {timerSeconds === 0 ? "No timer" : `${timerSeconds}s timer`}
              </span>
            </button>

            <button
              type="button"
              disabled={!ready}
              onClick={handleShutter}
              aria-label={countdown !== null ? "Cancel countdown" : "Capture photo"}
              className="flex h-16 w-16 shrink-0 items-center justify-center rounded-full border-2 border-white bg-white text-[#111113] transition-transform active:scale-95 disabled:opacity-40"
            >
              {countdown !== null ? (
                <X className="h-6 w-6 stroke-[2]" aria-hidden="true" />
              ) : (
                <Camera className="h-6 w-6 stroke-[1.8]" aria-hidden="true" />
              )}
            </button>

            <button
              type="button"
              onClick={() =>
                setFacingMode((prev) => (prev === "user" ? "environment" : "user"))
              }
              className="inline-flex min-h-[44px] min-w-[84px] items-center justify-center gap-1.5 border border-white/20 px-3 text-xs font-medium text-white transition-colors hover:border-white/50 whitespace-nowrap"
            >
              <RefreshCw className="h-4 w-4 stroke-[1.6]" aria-hidden="true" />
              <span>Flip</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
