import { useCallback, useEffect, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent, KeyboardEvent as ReactKeyboardEvent } from "react";
import { MoveHorizontal } from "lucide-react";

interface CompareSliderProps {
  beforeSrc: string;
  afterSrc: string;
  beforeLabel?: string;
  afterLabel?: string;
  position?: number;
  onPositionChange?: (value: number) => void;
}

export function CompareSlider({
  beforeSrc,
  afterSrc,
  beforeLabel = "Original",
  afterLabel = "Try-on",
  position: controlledPosition,
  onPositionChange,
}: CompareSliderProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [internalPosition, setInternalPosition] = useState(100);
  const draggingRef = useRef(false);

  const isControlled = typeof controlledPosition === "number";
  const position = isControlled ? controlledPosition : internalPosition;

  const setPosition = useCallback(
    (next: number | ((prev: number) => number)) => {
      if (isControlled && onPositionChange) {
        const resolved =
          typeof next === "function" ? next(controlledPosition) : next;
        onPositionChange(resolved);
      } else {
        setInternalPosition((prev) => {
          const resolved = typeof next === "function" ? next(prev) : next;
          onPositionChange?.(resolved);
          return resolved;
        });
      }
    },
    [isControlled, controlledPosition, onPositionChange],
  );

  useEffect(() => {
    if (!isControlled) {
      setInternalPosition(100);
    }
  }, [afterSrc, isControlled]);

  const updateFromClientX = useCallback(
    (clientX: number) => {
      const el = containerRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0) return;
      const next = ((clientX - rect.left) / rect.width) * 100;
      setPosition(Math.max(0, Math.min(100, Math.round(next * 10) / 10)));
    },
    [setPosition],
  );

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    draggingRef.current = true;
    event.currentTarget.setPointerCapture(event.pointerId);
    updateFromClientX(event.clientX);
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    updateFromClientX(event.clientX);
  };

  const handlePointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      setPosition((prev) => Math.max(0, prev - 5));
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      setPosition((prev) => Math.min(100, prev + 5));
    } else if (event.key === "Home") {
      event.preventDefault();
      setPosition(0);
    } else if (event.key === "End") {
      event.preventDefault();
      setPosition(100);
    }
  };

  const clipRight = `${100 - position}%`;

  return (
    <div
      ref={containerRef}
      role="slider"
      tabIndex={0}
      aria-label="Compare original photo with virtual try-on result"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(position)}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      onKeyDown={handleKeyDown}
      className="relative h-full w-full cursor-ew-resize touch-none select-none overflow-hidden bg-[#EFEFED]"
    >
      <img
        src={beforeSrc}
        alt="Original uploaded full-body photo"
        referrerPolicy="no-referrer"
        draggable={false}
        className="h-full w-full object-contain"
      />

      <div
        className="absolute inset-0 overflow-hidden"
        style={{ clipPath: `inset(0 ${clipRight} 0 0)` }}
      >
        <img
          src={afterSrc}
          alt="Virtual try-on result"
          referrerPolicy="no-referrer"
          draggable={false}
          className="h-full w-full object-contain"
        />
      </div>

      <div
        className="pointer-events-none absolute inset-x-0 bottom-0 flex items-center justify-between bg-gradient-to-t from-black/55 via-black/15 to-transparent px-4 pt-10 pb-3 text-xs font-medium text-white"
        aria-hidden="true"
      >
        <span className={position > 12 ? "opacity-95" : "opacity-40"}>
          {afterLabel}
        </span>
        <span className="hidden text-[11px] opacity-80 sm:inline">
          Drag to compare
        </span>
        <span className={position < 88 ? "opacity-95" : "opacity-40"}>
          {beforeLabel}
        </span>
      </div>

      <div
        className="pointer-events-none absolute inset-y-0 w-px bg-white/90 shadow-[0_0_8px_rgba(0,0,0,0.35)]"
        style={{ left: `${position}%` }}
        aria-hidden="true"
      >
        <div className="absolute top-1/2 left-1/2 flex h-11 w-11 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-[rgba(17,17,19,0.16)] bg-white/95 text-[#111113] shadow-md">
          <MoveHorizontal className="h-4 w-4 stroke-[1.75]" />
        </div>
      </div>
    </div>
  );
}
