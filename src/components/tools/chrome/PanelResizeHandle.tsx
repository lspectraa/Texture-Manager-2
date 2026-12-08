import {
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";

const KEY_STEP_PX = 16;
const KEY_STEP_LARGE_PX = 48;

type PanelResizeHandleProps = {
  ariaLabel: string;
  min: number;
  max: number;
  /** Extra cap as a fraction of the window width (the shell rail uses this). */
  viewportRatio?: number;
  onResize: (width: number) => void;
  onReset: () => void;
};

function widthCap(min: number, max: number, viewportRatio: number | undefined): number {
  if (!viewportRatio || typeof window === "undefined") {
    return max;
  }
  return Math.max(min, Math.min(max, Math.round(window.innerWidth * viewportRatio)));
}

function panelWidth(handle: HTMLElement, fallback: number): number {
  const panel = handle.closest("[data-resize-panel]");
  if (panel instanceof HTMLElement && panel.offsetWidth > 0) {
    return panel.offsetWidth;
  }
  return fallback;
}

/**
 * Left-edge drag handle for a right-side panel. Dragging left widens the panel.
 * Double-click restores the CSS default width.
 */
export function PanelResizeHandle({
  ariaLabel,
  min,
  max,
  viewportRatio,
  onResize,
  onReset,
}: PanelResizeHandleProps) {
  const ref = useRef<HTMLDivElement>(null);
  const onResizeRef = useRef(onResize);
  onResizeRef.current = onResize;
  const [valueNow, setValueNow] = useState(min);

  const clamp = (value: number): number => {
    const cap = widthCap(min, max, viewportRatio);
    return Math.min(cap, Math.max(min, Math.round(value)));
  };

  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) {
      return;
    }
    const next = panelWidth(node, min);
    setValueNow((previous) => (previous === next ? previous : next));
  });

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || event.detail > 1) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    const handle = event.currentTarget;
    const startX = event.clientX;
    const startWidth = panelWidth(handle, min);
    handle.classList.add("is-dragging");
    document.documentElement.classList.add("tm-panel-resizing");

    const onMove = (ev: PointerEvent) => {
      onResizeRef.current(clamp(startWidth + (startX - ev.clientX)));
    };
    const onUp = (ev: PointerEvent) => {
      if (handle.hasPointerCapture?.(ev.pointerId)) {
        handle.releasePointerCapture(ev.pointerId);
      }
      handle.classList.remove("is-dragging");
      document.documentElement.classList.remove("tm-panel-resizing");
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    try {
      handle.setPointerCapture(event.pointerId);
    } catch {
      // Capture needs an active pointer. Window listeners still track the drag.
    }
  };

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const node = ref.current;
    if (!node) {
      return;
    }
    const step = event.shiftKey ? KEY_STEP_LARGE_PX : KEY_STEP_PX;
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      onResize(clamp(panelWidth(node, min) + step));
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      onResize(clamp(panelWidth(node, min) - step));
    }
  };

  return (
    <div
      ref={ref}
      className="tm-panel-resize"
      role="separator"
      aria-orientation="vertical"
      aria-label={ariaLabel}
      aria-valuemin={min}
      aria-valuemax={widthCap(min, max, viewportRatio)}
      aria-valuenow={valueNow}
      tabIndex={0}
      onPointerDown={onPointerDown}
      onKeyDown={onKeyDown}
      onDoubleClick={(event) => {
        event.preventDefault();
        event.stopPropagation();
        onReset();
      }}
    />
  );
}
