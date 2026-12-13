import { useEffect, useState } from "react";
import { AlertCircle, Bookmark, Check, Loader2, RotateCcw } from "lucide-react";
import { GARMENT_CATEGORIES, OCCASION_OPTIONS } from "../types";
import type { GarmentCategory, TryOnResultState } from "../types";
import { SafeImage } from "./SafeImage";

interface TryOnResultPanelProps {
  result: TryOnResultState;
  saving: boolean;
  refreshingCritique: boolean;
  critiqueError: string | null;
  onRefreshCritique: (nextOccasion: string) => void;
  onSaveLook: (details: {
    label: string;
    garmentType: GarmentCategory;
    color: string;
  }) => void;
  onTryAnother: () => void;
  onOpenWardrobe: () => void;
}

export function TryOnResultPanel({
  result,
  saving,
  refreshingCritique,
  critiqueError,
  onRefreshCritique,
  onSaveLook,
  onTryAnother,
  onOpenWardrobe,
}: TryOnResultPanelProps) {
  const [label, setLabel] = useState(result.garmentMeta.label);
  const [garmentType, setGarmentType] = useState<GarmentCategory>(
    result.garmentMeta.garment_type,
  );
  const [color, setColor] = useState(result.garmentMeta.color);

  useEffect(() => {
    setLabel(result.isMix && result.mixTitle ? result.mixTitle : result.garmentMeta.label);
    setGarmentType(result.isMix ? "Set" : result.garmentMeta.garment_type);
    setColor(result.garmentMeta.color);
  }, [result]);

  const isSaved = Boolean(result.savedId);

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    if (saving || isSaved) return;
    onSaveLook({
      label: label.trim() || "Saved look",
      garmentType,
      color: color.trim() || "Neutral",
    });
  };

  return (
    <div className="flex flex-col">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-[#66666D]">
        <span>{result.occasion}</span>
        <span aria-hidden="true">·</span>
        <span>{result.vtonModel}</span>
        <span aria-hidden="true">·</span>
        <span>
          {result.faceCompositeApplied
            ? "Face & hair blended"
            : "Full frame rendered"}
        </span>
        {result.isMix && (
          <>
            <span aria-hidden="true">·</span>
            <span>Wardrobe pairing</span>
          </>
        )}
      </div>

      <h1 className="mt-2.5 text-[clamp(2rem,3.6vw,3.15rem)] leading-[1.06] font-medium tracking-[-0.015em] text-[#111113] [text-wrap:balance]">
        {result.critique.vibe_tag}
      </h1>

      <div className="mt-6 divide-y divide-[rgba(17,17,19,0.1)] border-y border-[rgba(17,17,19,0.1)]">
        {critiqueError ? (
          <div className="flex flex-wrap items-start justify-between gap-3 py-5 text-sm">
            <div className="flex min-w-0 flex-1 items-start gap-2.5">
              <AlertCircle
                className="mt-0.5 h-4 w-4 shrink-0 text-[#8C2D2D]"
                aria-hidden="true"
              />
              <p className="leading-relaxed text-[#4A4A50]">{critiqueError}</p>
            </div>
            <button
              type="button"
              disabled={refreshingCritique}
              onClick={() => onRefreshCritique(result.occasion)}
              className="min-h-[40px] border border-[#111113] px-3.5 text-xs font-medium text-[#111113] transition-colors hover:bg-[#111113] hover:text-white disabled:opacity-40 whitespace-nowrap shrink-0"
            >
              {refreshingCritique ? "Retrying..." : "Retry notes"}
            </button>
          </div>
        ) : (
          <>
            <section className={`py-4 sm:py-5 transition-opacity ${refreshingCritique ? "opacity-55" : "opacity-100"}`}>
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-sans text-[13px] font-semibold text-[#111113]">
                  What works
                </h2>
                {refreshingCritique && (
                  <span className="inline-flex items-center gap-1.5 text-xs text-[#66666D]">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    <span>Updating...</span>
                  </span>
                )}
              </div>
              <p className="mt-1.5 text-[15px] leading-relaxed text-[#4A4A50]">
                {result.critique.what_works}
              </p>
            </section>

            <section className={`py-4 sm:py-5 transition-opacity ${refreshingCritique ? "opacity-55" : "opacity-100"}`}>
              <h2 className="font-sans text-[13px] font-semibold text-[#111113]">
                Styling tip
              </h2>
              <p className="mt-1.5 text-[15px] leading-relaxed text-[#4A4A50]">
                {result.critique.tip}
              </p>
            </section>
          </>
        )}

        {/* Dynamic occasion switch to refresh styling advice without re-rendering GPU image */}
        <section className="py-4">
          <p className="text-xs font-medium text-[#4A4A50]">
            Check styling notes for another occasion
          </p>
          <div className="mt-2.5 flex flex-wrap gap-1.5">
            {OCCASION_OPTIONS.map((option) => {
              const active = result.occasion === option;
              return (
                <button
                  key={option}
                  type="button"
                  aria-pressed={active}
                  disabled={refreshingCritique}
                  onClick={() => {
                    if (!active || critiqueError) {
                      onRefreshCritique(option);
                    }
                  }}
                  className={`min-h-[38px] border px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 disabled:opacity-45 ${
                    active
                      ? "border-[#111113] bg-[#111113] text-[#FFFFFF]"
                      : "border-[rgba(17,17,19,0.14)] bg-[#FFFFFF] text-[#4A4A50] hover:border-[#111113] hover:text-[#111113]"
                  }`}
                >
                  {option}
                </button>
              );
            })}
          </div>
        </section>
      </div>

      <p className="mt-3 text-xs text-[#66666D]">
        Styling notes evaluate only the garments and occasion.
      </p>

      {/* Save look form */}
      <form onSubmit={handleSubmit} className="mt-7 space-y-4">
        <div className="flex items-center gap-3.5">
          <div className="h-16 w-12 shrink-0 overflow-hidden border border-[rgba(17,17,19,0.1)] bg-[#EFEFED]">
            <SafeImage
              src={result.garmentPreviewUrl}
              alt="Garment preview to save"
              className="h-full w-full object-cover"
            />
          </div>
          <div className="min-w-0 flex-1">
            <label
              htmlFor="save-garment-label"
              className="block text-xs font-medium text-[#4A4A50]"
            >
              Piece name
            </label>
            <input
              id="save-garment-label"
              type="text"
              maxLength={48}
              disabled={isSaved}
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="e.g. Tailored wool blazer"
              className="mt-1 h-11 w-full border-b border-[rgba(17,17,19,0.2)] bg-transparent text-sm text-[#111113] transition-colors focus:border-[#111113] focus:outline-none disabled:opacity-60"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label
              htmlFor="save-garment-type"
              className="block text-xs font-medium text-[#4A4A50]"
            >
              Garment type
            </label>
            <select
              id="save-garment-type"
              disabled={isSaved}
              value={garmentType}
              onChange={(e) => setGarmentType(e.target.value as GarmentCategory)}
              className="mt-1 h-11 w-full border-b border-[rgba(17,17,19,0.2)] bg-transparent text-sm text-[#111113] focus:border-[#111113] focus:outline-none disabled:opacity-60"
            >
              {GARMENT_CATEGORIES.map((category) => (
                <option key={category} value={category}>
                  {category}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label
              htmlFor="save-garment-color"
              className="block text-xs font-medium text-[#4A4A50]"
            >
              Color
            </label>
            <input
              id="save-garment-color"
              type="text"
              maxLength={32}
              disabled={isSaved}
              value={color}
              onChange={(e) => setColor(e.target.value)}
              placeholder="e.g. Espresso"
              className="mt-1 h-11 w-full border-b border-[rgba(17,17,19,0.2)] bg-transparent text-sm text-[#111113] transition-colors focus:border-[#111113] focus:outline-none disabled:opacity-60"
            />
          </div>
        </div>

        <div className="flex flex-col gap-3 pt-2 sm:flex-row">
          {isSaved ? (
            <button
              type="button"
              onClick={onOpenWardrobe}
              className="flex min-h-[48px] flex-1 items-center justify-center gap-2 bg-[#1E3A34] px-6 py-3 text-sm font-medium text-[#FFFFFF] transition-colors hover:bg-[#172E29] whitespace-nowrap shrink-0"
            >
              <Check className="h-4 w-4 stroke-[1.9]" aria-hidden="true" />
              <span>Saved — open wardrobe</span>
            </button>
          ) : (
            <button
              type="submit"
              disabled={saving}
              className="flex min-h-[48px] flex-1 items-center justify-center gap-2 bg-[#111113] px-6 py-3 text-sm font-medium text-[#FFFFFF] transition-colors hover:bg-[#27272A] disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <Bookmark className="h-4 w-4 stroke-[1.7]" aria-hidden="true" />
              <span>{saving ? "Saving look..." : "Save look"}</span>
            </button>
          )}

          <button
            type="button"
            onClick={onTryAnother}
            className="flex min-h-[48px] items-center justify-center gap-2 border border-[rgba(17,17,19,0.2)] px-5 py-3 text-sm font-medium text-[#111113] transition-colors hover:bg-[#EFEFED] whitespace-nowrap shrink-0"
          >
            <RotateCcw className="h-4 w-4 stroke-[1.6]" aria-hidden="true" />
            <span>Try another</span>
          </button>
        </div>
      </form>
    </div>
  );
}
