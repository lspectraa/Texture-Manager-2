import {
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import {
  clampPanelWidth,
  nextKeyboardWidth,
  panelWidthCap,
  type PanelLimits,
} from "./panelWidth";

type PanelResizeHandleProps = {
  ariaLabel: string;
  /** Entry from `PANEL_LIMITS` (min, max, optional window-width cap). */
  limits: PanelLimits;
  /** Stored width from `useStoredPanelWidth`; `null` = CSS default (measured from layout). */
  value: number | null;
  onResize: (width: number) => void;
  onReset: () => void;
};

function resizePanel(handle: HTMLElement | null): HTMLElement | null {
  const panel = handle?.closest("[data-resize-panel]");
  return panel instanceof HTMLElement ? panel : null;
}

function renderedWidth(handle: HTMLElement | null): number | null {
  const panel = resizePanel(handle);
  return panel && panel.offsetWidth > 0 ? panel.offsetWidth : null;
}

function windowWidth(): number | null {
  return typeof window === "undefined" ? null : window.innerWidth;
}

/**
 * Left-edge drag handle for a right-side panel. Dragging left widens the panel.
 * Double-click restores the CSS default width.
 *
 * Keyboard steps and the ARIA value come from `value` (React state), not from layout,
 * so a CSS width transition cannot shorten a step or leave `aria-valuenow` behind.
 * Only the CSS default (`value === null`) is measured, and kept current with a
 * ResizeObserver; the window-width cap follows `resize`.
 */
export function PanelResizeHandle({ ariaLabel, limits, value, onResize, onReset }: PanelResizeHandleProps) {
  const ref = useRef<HTMLDivElement>(null);
  const onResizeRef = useRef(onResize);
  onResizeRef.current = onResize;
  const [measured, setMeasured] = useState<number | null>(null);
  const [viewport, setViewport] = useState<number | null>(windowWidth);

  useLayoutEffect(() => {
    const handle = ref.current;
    const update = () => {
      setMeasured(renderedWidth(handle));
      setViewport(windowWidth());
    };
    update();
    window.addEventListener("resize", update);
    const panel = resizePanel(handle);
    const observer =
      panel && typeof ResizeObserver !== "undefined" ? new ResizeObserver(update) : null;
    if (panel) {
      observer?.observe(panel);
    }
    return () => {
      window.removeEventListener("resize", update);
      observer?.disconnect();
    };
  }, []);

  const { min } = limits;
  const cap = panelWidthCap(limits, viewport);
  const current = clampPanelWidth(value ?? measured ?? min, min, cap);

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || event.detail > 1) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    const handle = event.currentTarget;
    const startX = event.clientX;
    // Drag from what is on screen, so the edge does not jump under the pointer.
    const startWidth = clampPanelWidth(renderedWidth(handle) ?? current, min, cap);
    handle.classList.add("is-dragging");
    document.documentElement.classList.add("tm-panel-resizing");

    const onMove = (ev: PointerEvent) => {
      const dragCap = panelWidthCap(limits, windowWidth());
      onResizeRef.current(clampPanelWidth(startWidth + (startX - ev.clientX), min, dragCap));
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
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") {
      return;
    }
    event.preventDefault();
    // The handle is on the panel's left edge: Left widens, Right narrows.
    const direction = event.key === "ArrowLeft" ? 1 : -1;
    onResize(nextKeyboardWidth(current, direction, event.shiftKey, min, cap));
  };

  return (
    <div
      ref={ref}
      className="tm-panel-resize"
      role="separator"
      aria-orientation="vertical"
      aria-label={ariaLabel}
      aria-valuemin={min}
      aria-valuemax={cap}
      aria-valuenow={current}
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
