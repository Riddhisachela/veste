import { useMemo, useState } from "react";
import {
  AlertCircle,
  ArrowRight,
  Download,
  Layers,
  Loader2,
  Repeat2,
  Shirt,
  Trash2,
  X,
} from "lucide-react";
import { downloadDataUrl } from "../lib/imageUtils";
import type { OutfitMixSuggestion, WardrobeItem } from "../types";
import { SafeImage } from "./SafeImage";

const MIX_OCCASIONS = [
  "Any occasion",
  "Everyday",
  "Work",
  "Date night",
  "Dinner out",
  "Travel",
] as const;

interface WardrobeViewProps {
  items: WardrobeItem[];
  mixModeFocused: boolean;
  mixOccasion: string;
  mixLoading: boolean;
  mixError: string | null;
  mixSuggestions: OutfitMixSuggestion[];
  mixSearched: boolean;
  hasBasePhoto: boolean;
  onMixOccasionChange: (value: string) => void;
  onGenerateMixes: () => void;
  onTryMix: (suggestion: OutfitMixSuggestion) => void;
  onDeleteItem: (id: string) => void;
  onWearAgain: (item: WardrobeItem) => void;
  onStartTryOn: () => void;
}

export function WardrobeView({
  items,
  mixModeFocused,
  mixOccasion,
  mixLoading,
  mixError,
  mixSuggestions,
  mixSearched,
  hasBasePhoto,
  onMixOccasionChange,
  onGenerateMixes,
  onTryMix,
  onDeleteItem,
  onWearAgain,
  onStartTryOn,
}: WardrobeViewProps) {
  const [selectedType, setSelectedType] = useState<string>("All");
  const [flippedIds, setFlippedIds] = useState<Record<string, boolean>>({});
  const [activeItem, setActiveItem] = useState<WardrobeItem | null>(null);
  const [detailShowsGarment, setDetailShowsGarment] = useState(false);

  const singleSavedItems = useMemo(
    () => items.filter((item) => !item.isMix),
    [items],
  );
  const canMix = items.length >= 2;
  const mixSourceCount = singleSavedItems.length >= 2 ? singleSavedItems.length : items.length;

  const categories = useMemo(() => {
    const unique = Array.from(new Set(items.map((item) => item.garmentType)));
    return ["All", ...unique];
  }, [items]);

  const effectiveType = categories.includes(selectedType) ? selectedType : "All";

  const filteredItems = useMemo(() => {
    if (effectiveType === "All") return items;
    return items.filter((item) => item.garmentType === effectiveType);
  }, [items, effectiveType]);

  const itemsById = useMemo(() => {
    const map = new Map<string, WardrobeItem>();
    for (const item of items) {
      map.set(item.id, item);
    }
    return map;
  }, [items]);

  const toggleFlip = (id: string) => {
    setFlippedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const openDetail = (item: WardrobeItem) => {
    setDetailShowsGarment(false);
    setActiveItem(item);
  };

  return (
    <div className="veste-container pt-6 pb-16 md:pt-8 md:pb-20 xl:pt-10 xl:pb-24">
      <div className="flex flex-col gap-5 border-b border-[rgba(17,17,19,0.1)] pb-6 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-[clamp(2rem,3.5vw,3rem)] leading-[1.06] font-medium tracking-[-0.015em] text-[#111113]">
            {mixModeFocused ? "Mix your wardrobe" : "My virtual wardrobe"}
          </h1>
          <p className="mt-2 text-sm text-[#66666D]">
            <span className="tabular-nums">
              {items.length} saved {items.length === 1 ? "look" : "looks"}
            </span>
            <span aria-hidden="true"> · </span>
            <span>Stored privately on this device</span>
          </p>
        </div>

        {canMix && (
          <button
            type="button"
            disabled={mixLoading}
            onClick={onGenerateMixes}
            className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 bg-[#111113] px-6 py-2.5 text-sm font-medium text-[#FFFFFF] transition-colors hover:bg-[#27272A] disabled:opacity-50 sm:w-auto whitespace-nowrap shrink-0"
          >
            {mixLoading ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                <span>Finding pairings...</span>
              </>
            ) : (
              <>
                <Layers className="h-4 w-4 stroke-[1.7]" aria-hidden="true" />
                <span>Mix it</span>
              </>
            )}
          </button>
        )}
      </div>

      {/* Empty wardrobe state */}
      {items.length === 0 ? (
        <div className="mx-auto flex max-w-md flex-col items-center py-16 text-center sm:py-24">
          <Shirt className="h-8 w-8 stroke-[1.3] text-[#66666D]" aria-hidden="true" />
          <h2 className="mt-4 text-[28px] leading-tight font-medium text-[#111113]">
            Your rack is empty
          </h2>
          <p className="mt-2 text-sm leading-relaxed text-[#4A4A50]">
            Complete a virtual try-on and tap <span className="font-medium text-[#111113]">Save look</span> to keep the garment, color, category, and fitted result here. Save two or more pieces to build outfit combinations with Mix it.
          </p>
          <button
            type="button"
            onClick={onStartTryOn}
            className="mt-7 min-h-[48px] w-full bg-[#111113] px-7 py-3 text-sm font-medium text-[#FFFFFF] transition-colors hover:bg-[#27272A] sm:w-auto whitespace-nowrap"
          >
            Start a try-on
          </button>
        </div>
      ) : (
        <>
          {(mixModeFocused ||
            mixSearched ||
            mixLoading ||
            mixError ||
            mixSuggestions.length > 0 ||
            items.length === 1) && (
            <section
              aria-label="Outfit mix suggestions"
              className="mt-8 border-b border-[rgba(17,17,19,0.1)] pb-9"
            >
              <div>
                <h2 className="font-sans text-sm font-semibold text-[#111113]">
                  Saved-item combinations
                </h2>
                <p className="mt-0.5 text-[13px] leading-relaxed text-[#66666D]">
                  {canMix
                    ? `Up to 2 pairings built exclusively from your ${mixSourceCount} saved pieces. Tap either combination to generate a layered try-on.`
                    : "Save one more piece to unlock outfit combinations from your wardrobe."}
                </p>
              </div>

              {canMix && (
                <div className="mt-4 flex flex-wrap items-center gap-2">
                  {MIX_OCCASIONS.map((option) => {
                    const active = mixOccasion === option;
                    return (
                      <button
                        key={option}
                        type="button"
                        aria-pressed={active}
                        disabled={mixLoading}
                        onClick={() => onMixOccasionChange(option)}
                        className={`min-h-[42px] border px-3.5 py-1.5 text-[13px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                          active
                            ? "border-[#111113] bg-[#111113] text-[#FFFFFF]"
                            : "border-[rgba(17,17,19,0.15)] bg-[#FFFFFF] text-[#111113] hover:border-[#111113]"
                        }`}
                      >
                        {option}
                      </button>
                    );
                  })}
                </div>
              )}

              {mixError && (
                <div
                  role="alert"
                  className="mt-5 flex flex-wrap items-start justify-between gap-3 border border-[#8C2D2D]/35 bg-[#FFFFFF] px-4 py-3 text-[13px] text-[#111113]"
                >
                  <div className="flex min-w-0 flex-1 items-start gap-2.5">
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#8C2D2D]" aria-hidden="true" />
                    <span className="leading-relaxed">{mixError}</span>
                  </div>
                  <button
                    type="button"
                    disabled={mixLoading}
                    onClick={onGenerateMixes}
                    className="min-h-[40px] border border-[#111113] px-3.5 text-xs font-medium text-[#111113] hover:bg-[#111113] hover:text-white whitespace-nowrap shrink-0"
                  >
                    Try again
                  </button>
                </div>
              )}

              {!mixLoading && mixSearched && !mixError && mixSuggestions.length === 0 && (
                <p className="mt-5 text-sm text-[#4A4A50]">
                  Your current saved items do not form a compatible layered outfit yet. Save a pairing such as a top and trousers or a dress and jacket, then run Mix it again.
                </p>
              )}

              {mixSuggestions.length > 0 && (
                <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-2">
                  {mixSuggestions.slice(0, 2).map((combo, index) => {
                    const matched = combo.itemIds
                      .map((id) => itemsById.get(id))
                      .filter((entry): entry is WardrobeItem => Boolean(entry));
                    if (matched.length < 2) return null;

                    return (
                      <button
                        key={combo.id}
                        type="button"
                        onClick={() => onTryMix(combo)}
                        className="group flex flex-col justify-between border border-[rgba(17,17,19,0.12)] bg-[#FFFFFF] p-5 text-left transition-colors hover:border-[#111113]"
                      >
                        <div className="w-full">
                          <div className="flex items-center justify-between gap-2 text-xs text-[#66666D]">
                            <span>Option 0{index + 1} · {combo.occasion}</span>
                            <span className="tabular-nums whitespace-nowrap">{matched.length} saved pieces</span>
                          </div>

                          <div
                            className={`mt-3.5 grid gap-3 ${
                              matched.length === 3 ? "grid-cols-3" : "grid-cols-2"
                            }`}
                          >
                            {matched.map((piece) => (
                              <div key={piece.id} className="min-w-0">
                                <div className="aspect-[3/4] w-full overflow-hidden bg-[#EFEFED]">
                                  <SafeImage
                                    src={piece.garmentImage}
                                    alt={piece.label}
                                    className="h-full w-full object-cover"
                                  />
                                </div>
                                <p className="mt-1.5 truncate text-xs font-medium text-[#111113]">
                                  {piece.label}
                                </p>
                                <p className="truncate text-[11px] text-[#66666D]">
                                  {piece.garmentType} · {piece.color}
                                </p>
                              </div>
                            ))}
                          </div>

                          <h3 className="font-editorial mt-4 text-2xl leading-tight font-medium text-[#111113]">
                            {combo.title}
                          </h3>
                          <p className="mt-1.5 text-[13px] leading-relaxed text-[#4A4A50]">
                            {combo.rationale}
                          </p>
                          <p className="mt-2 text-xs leading-relaxed text-[#66666D]">
                            {combo.stylingNote}
                          </p>
                        </div>

                        <div className="mt-5 flex w-full items-center justify-between border-t border-[rgba(17,17,19,0.08)] pt-3.5 text-[13px] font-medium text-[#111113]">
                          <span>
                            {hasBasePhoto
                              ? "Try this combination on"
                              : "Add your photo to try on"}
                          </span>
                          <ArrowRight
                            className="h-4 w-4 stroke-[1.7] transition-transform duration-200 group-hover:translate-x-1"
                            aria-hidden="true"
                          />
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}

              {canMix && !mixSearched && !mixLoading && mixModeFocused && (
                <div className="mt-6">
                  <button
                    type="button"
                    onClick={onGenerateMixes}
                    className="min-h-[46px] w-full border border-[#111113] px-5 py-2.5 text-sm font-medium text-[#111113] transition-colors hover:bg-[#111113] hover:text-[#FFFFFF] sm:w-auto whitespace-nowrap"
                  >
                    Suggest combinations
                  </button>
                </div>
              )}
            </section>
          )}

          {/* Category filter row */}
          {categories.length > 2 && (
            <div
              role="group"
              aria-label="Filter wardrobe by garment type"
              className="mt-7 flex items-center gap-2 overflow-x-auto pb-1"
            >
              {categories.map((category) => {
                const active = effectiveType === category;
                return (
                  <button
                    key={category}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setSelectedType(category)}
                    className={`min-h-[42px] border px-3.5 py-1.5 text-[13px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                      active
                        ? "border-[#111113] bg-[#111113] text-[#FFFFFF]"
                        : "border-[rgba(17,17,19,0.14)] bg-transparent text-[#4A4A50] hover:border-[#111113] hover:text-[#111113]"
                    }`}
                  >
                    {category}
                  </button>
                );
              })}
            </div>
          )}

          {/* Single-column on narrow phones, expanding cleanly across tablet (2), laptop (3), and desktop (4) */}
          <div className="mt-7 grid grid-cols-1 gap-x-5 gap-y-8 sm:grid-cols-2 sm:gap-x-6 sm:gap-y-10 lg:grid-cols-3 xl:grid-cols-4">
            {filteredItems.map((item) => {
              const showingGarment = Boolean(flippedIds[item.id]);
              return (
                <article key={item.id} className="group flex flex-col">
                  <div className="relative aspect-[3/4] w-full overflow-hidden border border-[rgba(17,17,19,0.08)] bg-[#EFEFED]">
                    <button
                      type="button"
                      onClick={() => openDetail(item)}
                      className="block h-full w-full text-left"
                      aria-label={`Inspect ${item.label}`}
                    >
                      <SafeImage
                        src={showingGarment ? item.garmentImage : item.resultImage}
                        alt={
                          showingGarment
                            ? `${item.label} garment image`
                            : `${item.label} try-on result`
                        }
                        className="h-full w-full object-cover object-top transition-transform duration-200 group-hover:scale-[1.015]"
                      />
                    </button>

                    <button
                      type="button"
                      onClick={() => toggleFlip(item.id)}
                      aria-label={
                        showingGarment
                          ? `Show try-on preview for ${item.label}`
                          : `Show garment image for ${item.label}`
                      }
                      className="absolute right-2.5 bottom-2.5 inline-flex min-h-[40px] items-center gap-1.5 border border-[rgba(17,17,19,0.14)] bg-[#FFFFFF]/94 px-3 text-xs font-medium text-[#111113] backdrop-blur-sm transition-colors hover:bg-[#FFFFFF] whitespace-nowrap"
                    >
                      <Repeat2 className="h-3.5 w-3.5 stroke-[1.7]" aria-hidden="true" />
                      <span>{showingGarment ? "Result" : "Piece"}</span>
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => openDetail(item)}
                    className="mt-3 text-left"
                  >
                    <h3 className="truncate font-sans text-[15px] font-medium text-[#111113]">
                      {item.label}
                    </h3>
                    <p className="mt-0.5 truncate text-xs text-[#66666D]">
                      <span>{item.garmentType}</span>
                      <span aria-hidden="true"> · </span>
                      <span>{item.color}</span>
                      <span aria-hidden="true"> · </span>
                      <span>{item.occasion}</span>
                    </p>
                  </button>
                </article>
              );
            })}
          </div>
        </>
      )}

      {/* Detail inspection dialog */}
      {activeItem && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-[#111113]/55 p-0 backdrop-blur-[2px] md:items-center md:p-6"
          role="dialog"
          aria-modal="true"
          aria-labelledby="wardrobe-detail-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) setActiveItem(null);
          }}
        >
          <div className="grid max-h-[92dvh] w-full max-w-3xl grid-cols-1 overflow-y-auto rounded-t-2xl border border-[rgba(17,17,19,0.12)] bg-[#FFFFFF] md:grid-cols-12 md:rounded-xl pb-safe">
            <div className="relative aspect-[3/4] max-h-[52dvh] bg-[#EFEFED] md:col-span-6 md:aspect-auto md:max-h-none md:min-h-[480px]">
              <SafeImage
                src={detailShowsGarment ? activeItem.garmentImage : activeItem.resultImage}
                alt={activeItem.label}
                className="h-full w-full object-contain"
              />
              <button
                type="button"
                onClick={() => setDetailShowsGarment((prev) => !prev)}
                className="absolute bottom-3 left-3 inline-flex min-h-[44px] items-center gap-1.5 border border-[rgba(17,17,19,0.16)] bg-[#FFFFFF]/95 px-3.5 text-xs font-medium text-[#111113]"
              >
                <Repeat2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{detailShowsGarment ? "View try-on" : "View garment"}</span>
              </button>
            </div>

            <div className="flex flex-col justify-between p-5 sm:p-6 md:col-span-6 md:p-7">
              <div>
                <div className="flex items-start justify-between gap-3">
                  <p className="text-xs text-[#66666D]">
                    {activeItem.garmentType} · {activeItem.color} · {activeItem.occasion}
                    {activeItem.vtonModel ? ` · ${activeItem.vtonModel}` : ""}
                  </p>
                  <button
                    type="button"
                    onClick={() => setActiveItem(null)}
                    aria-label="Close look details"
                    className="-mt-2 -mr-2 flex h-11 w-11 shrink-0 items-center justify-center text-[#4A4A50] hover:text-[#111113]"
                  >
                    <X className="h-5 w-5 stroke-[1.5]" aria-hidden="true" />
                  </button>
                </div>

                <h2
                  id="wardrobe-detail-title"
                  className="mt-1.5 text-[30px] leading-[1.08] font-medium text-[#111113]"
                >
                  {activeItem.label}
                </h2>
                <p className="mt-1 text-sm font-medium text-[#4A4A50]">
                  {activeItem.vibeTag}
                </p>

                <div className="mt-5 divide-y divide-[rgba(17,17,19,0.09)] border-y border-[rgba(17,17,19,0.09)] text-sm">
                  <div className="py-3.5">
                    <p className="text-xs font-semibold text-[#111113]">What works</p>
                    <p className="mt-1 leading-relaxed text-[#4A4A50]">
                      {activeItem.whatWorks}
                    </p>
                  </div>
                  <div className="py-3.5">
                    <p className="text-xs font-semibold text-[#111113]">Styling tip</p>
                    <p className="mt-1 leading-relaxed text-[#4A4A50]">
                      {activeItem.tip}
                    </p>
                  </div>
                </div>
              </div>

              <div className="mt-6 space-y-2.5">
                {!activeItem.isMix && (
                  <button
                    type="button"
                    onClick={() => {
                      const chosen = activeItem;
                      setActiveItem(null);
                      onWearAgain(chosen);
                    }}
                    className="min-h-[48px] w-full bg-[#111113] px-5 py-2.5 text-sm font-medium text-[#FFFFFF] transition-colors hover:bg-[#27272A]"
                  >
                    Try on again
                  </button>
                )}

                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() =>
                      downloadDataUrl(
                        detailShowsGarment
                          ? activeItem.garmentImage
                          : activeItem.resultImage,
                        `veste-${activeItem.label.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.jpg`,
                      )
                    }
                    className="inline-flex min-h-[44px] items-center justify-center gap-1.5 border border-[rgba(17,17,19,0.18)] px-3 text-[13px] font-medium text-[#111113] hover:bg-[#F8F8F7] whitespace-nowrap"
                  >
                    <Download className="h-4 w-4 stroke-[1.6]" aria-hidden="true" />
                    <span>Download</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      const targetId = activeItem.id;
                      setActiveItem(null);
                      onDeleteItem(targetId);
                    }}
                    className="inline-flex min-h-[44px] items-center justify-center gap-1.5 border border-[#8C2D2D]/35 px-3 text-[13px] font-medium text-[#8C2D2D] hover:bg-[#8C2D2D]/5 whitespace-nowrap"
                  >
                    <Trash2 className="h-4 w-4 stroke-[1.6]" aria-hidden="true" />
                    <span>Remove</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
