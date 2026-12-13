import { useEffect } from "react";
import { AlertTriangle, X } from "lucide-react";

interface ConfirmDeleteModalProps {
  open: boolean;
  savedCount: number;
  hasBasePhoto: boolean;
  deleting: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmDeleteModal({
  open,
  savedCount,
  hasBasePhoto,
  deleting,
  onConfirm,
  onCancel,
}: ConfirmDeleteModalProps) {
  useEffect(() => {
    if (!open) return;
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !deleting) onCancel();
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [open, deleting, onCancel]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-[#111113]/50 p-0 backdrop-blur-[2px] sm:items-center sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-labelledby="delete-data-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !deleting) onCancel();
      }}
    >
      <div className="w-full max-w-md rounded-t-2xl border border-[rgba(17,17,19,0.12)] bg-[#FFFFFF] px-6 pt-5 pb-6 shadow-xl sm:rounded-xl sm:p-8 pb-safe">
        <div className="mx-auto mb-4 h-1 w-10 rounded-full bg-[#111113]/15 sm:hidden" aria-hidden="true" />

        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-2 text-[#8C2D2D]">
            <AlertTriangle className="h-5 w-5 shrink-0 stroke-[1.6]" aria-hidden="true" />
            <span className="text-[13px] font-medium">Permanent deletion</span>
          </div>
          <button
            type="button"
            disabled={deleting}
            onClick={onCancel}
            aria-label="Close confirmation"
            className="-mt-1.5 -mr-2 flex h-11 w-11 items-center justify-center text-[#4A4A50] transition-colors hover:text-[#111113] disabled:opacity-40"
          >
            <X className="h-5 w-5 stroke-[1.5]" aria-hidden="true" />
          </button>
        </div>

        <h2
          id="delete-data-title"
          className="mt-3 text-[28px] leading-[1.1] font-medium text-[#111113]"
        >
          Delete all your data?
        </h2>

        <p className="mt-3 text-sm leading-relaxed text-[#4A4A50]">
          This permanently clears{" "}
          <span className="tabular-nums font-medium text-[#111113]">
            {savedCount} saved {savedCount === 1 ? "look" : "looks"}
          </span>
          {hasBasePhoto ? ", your reference photo" : ""}, any active try-on preview, and your upload consent record from this browser. This cannot be undone.
        </p>

        <div className="mt-6 flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
          <button
            type="button"
            disabled={deleting}
            onClick={onCancel}
            className="min-h-[46px] border border-[rgba(17,17,19,0.18)] px-5 py-2.5 text-sm font-medium text-[#111113] transition-colors hover:bg-[#F8F8F7] disabled:opacity-40 whitespace-nowrap shrink-0"
          >
            Keep data
          </button>
          <button
            type="button"
            disabled={deleting}
            onClick={onConfirm}
            className="min-h-[46px] bg-[#8C2D2D] px-6 py-2.5 text-sm font-medium text-[#FFFFFF] transition-colors hover:bg-[#732323] disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            {deleting ? "Deleting..." : "Delete my data"}
          </button>
        </div>
      </div>
    </div>
  );
}
