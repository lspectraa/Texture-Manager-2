import { useRef, type CSSProperties, type KeyboardEvent, type PointerEvent } from "react";
import { useRangeDoubleReset } from "../../hooks/useRangeDoubleReset";

/** How much further Shift or Page Up/Down goes than an arrow key. */
const BIG_STEP = 10;

/** Keeps sums of 0.01 steps on the step grid. */
const tidy = (value: number): number => Math.round(value * 1e6) / 1e6;

export const clampTo = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value));

/** Captures the pointer, so that a drag goes on outside the control. */
export function capturePointer(event: PointerEvent<HTMLElement>): void {
  try {
    event.currentTarget.setPointerCapture(event.pointerId);
  } catch {
    // The pointer is up again already. The press still counts.
  }
}

type PickerSliderProps = {
  label: string;
  value: number;
  min?: number;
  max: number;
  step: number;
  /** What a screen reader says, with the unit. */
  valueText: string;
  /** `down` starts at the top (hue), `up` at the bottom (alpha). */
  direction?: "right" | "down" | "up";
  /** The ramp the slider runs over. */
  track: string;
  /** The colour of the handle. */
  thumb: string;
  hint?: string;
  className?: string;
  onChange: (value: number) => void;
  /** The drag, or the key press, is over. */
  onEnd: () => void;
  onReset?: () => void;
};

/** One channel of a colour as a ramp with a round handle. */
export function PickerSlider({
  label,
  value,
  min = 0,
  max,
  step,
  valueText,
  direction = "right",
  track,
  thumb,
  hint,
  className = "",
  onChange,
  onEnd,
  onReset,
}: PickerSliderProps) {
  const dragging = useRef(false);
  const doubleReset = useRangeDoubleReset(() => onReset?.());

  const setFromPointer = (event: PointerEvent<HTMLDivElement>): void => {
    const box = event.currentTarget.getBoundingClientRect();
    const share =
      direction === "right"
        ? (event.clientX - box.left) / Math.max(1, box.width)
        : (event.clientY - box.top) / Math.max(1, box.height);
    const part = clampTo(direction === "up" ? 1 - share : share, 0, 1);
    onChange(tidy(min + Math.round((part * (max - min)) / step) * step));
  };
  const release = (): void => {
    if (dragging.current) {
      dragging.current = false;
      onEnd();
    }
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const by = step * (event.shiftKey ? BIG_STEP : 1);
    // An arrow moves the handle the way it points, so Down is "more" where the ramp starts on top.
    const down = direction === "down" ? by : -by;
    const target: Record<string, number> = {
      ArrowRight: value + by,
      ArrowLeft: value - by,
      ArrowUp: value - down,
      ArrowDown: value + down,
      PageUp: value + step * BIG_STEP,
      PageDown: value - step * BIG_STEP,
      Home: min,
      End: max,
    };
    const next = target[event.key];
    if (next === undefined || event.ctrlKey || event.metaKey || event.altKey) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    onChange(clampTo(tidy(next), min, max));
  };

  return (
    <div
      className={`tm-cp-slider is-${direction}${className ? ` ${className}` : ""}`}
      style={{ "--cp-at": (value - min) / (max - min), "--cp-track": track } as CSSProperties}
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-orientation={direction === "right" ? "horizontal" : "vertical"}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={value}
      aria-valuetext={valueText}
      title={hint}
      onPointerDown={(event) => {
        if (event.button !== 0) {
          return;
        }
        dragging.current = true;
        capturePointer(event);
        if (onReset) {
          doubleReset.onPointerDown(event);
        }
        setFromPointer(event);
      }}
      onPointerMove={(event) => {
        if (!dragging.current) {
          return;
        }
        if (onReset) {
          doubleReset.onPointerMove(event);
        }
        setFromPointer(event);
      }}
      onPointerUp={(event) => {
        if (onReset) {
          doubleReset.onPointerUp(event);
        }
        release();
      }}
      onPointerCancel={release}
      onLostPointerCapture={release}
      onKeyDown={onKeyDown}
      onKeyUp={onEnd}
      onBlur={onEnd}
    >
      <span className="tm-cp-slider-thumb" style={{ background: thumb }} aria-hidden="true" />
    </div>
  );
}
