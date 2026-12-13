import { useEffect, useState } from "react";
import { ShieldCheck, X } from "lucide-react";

interface ConsentSheetProps {
  open: boolean;
  onAccept: () => void;
  onCancel: () => void;
}

export function ConsentSheet({ open, onAccept, onCancel }: ConsentSheetProps) {
  const [confirmedAdult, setConfirmedAdult] = useState(false);

  useEffect(() => {
    if (!open) {
      setConfirmedAdult(false);
      return;
    }
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onCancel();
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [open, onCancel]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-[#111113]/50 p-0 backdrop-blur-[2px] sm:items-center sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-labelledby="consent-dialog-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
    >
      <div className="w-full max-w-lg rounded-t-2xl border border-[rgba(17,17,19,0.12)] bg-[#FFFFFF] px-6 pt-5 pb-6 shadow-xl sm:rounded-xl sm:p-8 pb-safe">
        <div className="mx-auto mb-4 h-1 w-10 rounded-full bg-[#111113]/15 sm:hidden" aria-hidden="true" />

        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-2.5 text-[#1E3A34]">
            <ShieldCheck className="h-5 w-5 shrink-0 stroke-[1.6]" aria-hidden="true" />
            <span className="text-[13px] font-medium">Photo privacy notice</span>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Close privacy consent notice"
            className="-mt-1.5 -mr-2 flex h-11 w-11 items-center justify-center text-[#4A4A50] transition-colors hover:text-[#111113]"
          >
            <X className="h-5 w-5 stroke-[1.5]" aria-hidden="true" />
          </button>
        </div>

        <h2
          id="consent-dialog-title"
          className="mt-3 text-[28px] leading-[1.1] font-medium tracking-[-0.01em] text-[#111113]"
        >
          Before you upload a photo
        </h2>

        <p className="mt-3 text-sm leading-relaxed text-[#4A4A50]">
          Your privacy comes first. Here is exactly what happens when you add photos to Veste:
        </p>

        <ul className="mt-5 divide-y divide-[rgba(17,17,19,0.08)] border-y border-[rgba(17,17,19,0.08)] text-sm leading-relaxed text-[#111113]">
          <li className="py-3">
            Photos are sent only during your session to check framing, fit the garment, and write styling notes about the clothes. Nothing is stored on our server.
          </li>
          <li className="py-3">
            Your face and hair pixels are blended back locally inside your browser so your identity stays consistent.
          </li>
          <li className="py-3">
            Saved looks stay solely on this device in browser storage, and you can wipe everything at any time with <span className="font-medium">Delete my data</span>.
          </li>
        </ul>

        <label className="mt-5 flex min-h-[44px] cursor-pointer items-start gap-3 select-none">
          <input
            type="checkbox"
            checked={confirmedAdult}
            onChange={(e) => setConfirmedAdult(e.target.checked)}
            className="mt-0.5 h-5 w-5 shrink-0 cursor-pointer accent-[#111113]"
          />
          <span className="text-[13px] leading-snug text-[#4A4A50]">
            I agree to process my photos for virtual try-on, and I confirm any person pictured is an adult who has consented to this upload.
          </span>
        </label>

        <div className="mt-6 flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
          <button
            type="button"
            onClick={onCancel}
            className="min-h-[46px] border border-[rgba(17,17,19,0.18)] px-5 py-2.5 text-sm font-medium text-[#111113] transition-colors hover:bg-[#F8F8F7] whitespace-nowrap shrink-0"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!confirmedAdult}
            onClick={onAccept}
            className="min-h-[46px] bg-[#111113] px-6 py-2.5 text-sm font-medium text-[#FFFFFF] transition-colors hover:bg-[#27272A] disabled:cursor-not-allowed disabled:bg-[#111113]/25 whitespace-nowrap shrink-0"
          >
            Agree and continue
          </button>
        </div>
      </div>
    </div>
  );
}
