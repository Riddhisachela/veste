import { ShieldCheck, Trash2 } from "lucide-react";
import type { ConsentRecord, ImageAsset } from "../types";
import { SafeImage } from "./SafeImage";

interface PrivacyViewProps {
  consent: ConsentRecord | null;
  savedCount: number;
  basePhoto: ImageAsset | null;
  onOpenConsent: () => void;
  onRevokeConsent: () => void;
  onRemoveBasePhoto: () => void;
  onRequestDeleteAll: () => void;
}

export function PrivacyView({
  consent,
  savedCount,
  basePhoto,
  onOpenConsent,
  onRevokeConsent,
  onRemoveBasePhoto,
  onRequestDeleteAll,
}: PrivacyViewProps) {
  const formattedDate = consent?.acceptedAt
    ? new Date(consent.acceptedAt).toLocaleDateString(undefined, {
        year: "numeric",
        month: "short",
        day: "numeric",
      })
    : null;

  return (
    <div className="veste-container pt-6 pb-16 md:pt-8 md:pb-20 xl:pt-10 xl:pb-24">
      <div className="mx-auto max-w-3xl">
        <h1 className="text-[clamp(2rem,3.5vw,3rem)] leading-[1.06] font-medium tracking-[-0.015em] text-[#111113]">
          Privacy &amp; your data
        </h1>
        <p className="mt-3 max-w-xl text-[15px] leading-relaxed text-[#4A4A50]">
          You stay in control of every photo you upload or capture. Veste keeps your saved wardrobe strictly inside this browser and forwards images only long enough to generate your try-on.
        </p>

        <div className="mt-9 divide-y divide-[rgba(17,17,19,0.1)] border-y border-[rgba(17,17,19,0.1)]">
          <section className="flex flex-col gap-4 py-6 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="font-sans text-sm font-semibold text-[#111113]">
                Upload &amp; camera consent
              </h2>
              <p className="mt-1 text-sm text-[#4A4A50]">
                {consent?.accepted ? (
                  <span className="inline-flex items-center gap-1.5 text-[#1E3A34]">
                    <ShieldCheck className="h-4 w-4 shrink-0 stroke-[1.8]" aria-hidden="true" />
                    <span>Granted{formattedDate ? ` on ${formattedDate}` : ""}</span>
                  </span>
                ) : (
                  "Not granted yet. You will be asked before uploading or taking a photo."
                )}
              </p>
            </div>
            {consent?.accepted ? (
              <button
                type="button"
                onClick={onRevokeConsent}
                className="min-h-[44px] w-full border border-[rgba(17,17,19,0.2)] px-4 py-2 text-[13px] font-medium text-[#111113] transition-colors hover:bg-[#EFEFED] sm:w-auto whitespace-nowrap shrink-0"
              >
                Revoke consent
              </button>
            ) : (
              <button
                type="button"
                onClick={onOpenConsent}
                className="min-h-[44px] w-full bg-[#111113] px-5 py-2 text-[13px] font-medium text-[#FFFFFF] transition-colors hover:bg-[#27272A] sm:w-auto whitespace-nowrap shrink-0"
              >
                Review &amp; agree
              </button>
            )}
          </section>

          <section className="flex flex-col gap-4 py-6 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-4">
              {basePhoto && (
                <div className="h-16 w-12 shrink-0 overflow-hidden border border-[rgba(17,17,19,0.12)] bg-[#EFEFED]">
                  <SafeImage
                    src={basePhoto.dataUrl}
                    alt="Stored reference full-body photo"
                    className="h-full w-full object-cover"
                  />
                </div>
              )}
              <div>
                <h2 className="font-sans text-sm font-semibold text-[#111113]">
                  Saved reference photo
                </h2>
                <p className="mt-1 text-sm text-[#4A4A50]">
                  {basePhoto
                    ? "Kept locally on this device so you can test saved wardrobe pairings in one tap."
                    : "No reference photo is currently stored on this device."}
                </p>
              </div>
            </div>
            {basePhoto && (
              <button
                type="button"
                onClick={onRemoveBasePhoto}
                className="min-h-[44px] w-full border border-[rgba(17,17,19,0.2)] px-4 py-2 text-[13px] font-medium text-[#111113] transition-colors hover:bg-[#EFEFED] sm:w-auto whitespace-nowrap shrink-0"
              >
                Remove photo
              </button>
            )}
          </section>

          <section className="py-6">
            <h2 className="font-sans text-sm font-semibold text-[#111113]">
              Open-source try-on processing
            </h2>
            <p className="mt-1 text-sm leading-relaxed text-[#4A4A50]">
              Try-on renders run server-side through free hosted open-source Hugging Face Spaces (IDM-VTON first, with optional authenticated fallback to FASHN VTON 1.5, Leffa, and OOTDiffusion) using encrypted HTTPS connections, while face-and-hair blending runs locally in your browser. All service tokens stay strictly on the server and are never exposed to frontend code.
            </p>
          </section>

          <section className="py-6">
            <h2 className="font-sans text-sm font-semibold text-[#111113]">
              Local wardrobe storage
            </h2>
            <p className="mt-1 text-sm leading-relaxed text-[#4A4A50]">
              Currently storing{" "}
              <span className="tabular-nums font-medium text-[#111113]">
                {savedCount} saved {savedCount === 1 ? "look" : "looks"}
              </span>{" "}
              in this browser. API responses disable caching, no photos are stored on the server, and styling notes evaluate only clothing — never your face or body.
            </p>
          </section>

          <section className="flex flex-col gap-4 py-7 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="font-sans text-sm font-semibold text-[#8C2D2D]">
                Erase everything on this device
              </h2>
              <p className="mt-1 text-sm text-[#4A4A50]">
                Permanently deletes your reference photo, every saved wardrobe item, active preview images, and your consent record.
              </p>
            </div>
            <button
              type="button"
              onClick={onRequestDeleteAll}
              className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 bg-[#8C2D2D] px-5 py-2.5 text-sm font-medium text-[#FFFFFF] transition-colors hover:bg-[#732323] sm:w-auto whitespace-nowrap shrink-0"
            >
              <Trash2 className="h-4 w-4 stroke-[1.7]" aria-hidden="true" />
              <span>Delete my data</span>
            </button>
          </section>
        </div>
      </div>
    </div>
  );
}
