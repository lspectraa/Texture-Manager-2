import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { useTranslation } from "react-i18next";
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
 * Double-click or Enter restores the CSS default width. Keys follow the WAI-ARIA
 * window splitter: Left/Up widen, Right/Down narrow (Shift = large step),
 * Home = min, End = largest width allowed at this window size.
 *
 * Keyboard steps and the ARIA value come from `value` (React state), not from layout,
 * so a CSS width transition cannot shorten a step or leave `aria-valuenow` behind.
 * Only the CSS default (`value === null`) is measured, and kept current with a
 * ResizeObserver; the window-width cap follows `resize`.
 */
export function PanelResizeHandle({ ariaLabel, limits, value, onResize, onReset }: PanelResizeHandleProps) {
  const { t } = useTranslation("navigation");
  const ref = useRef<HTMLDivElement>(null);
  const onResizeRef = useRef(onResize);
  onResizeRef.current = onResize;
  /** Ends the active drag: listeners, pointer capture and the global resizing class. */
  const endDragRef = useRef<(() => void) | null>(null);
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

  // A drag must not outlive the handle (rail collapse, page change, Pack/report swap).
  useEffect(() => () => endDragRef.current?.(), []);

  const { min } = limits;
  const cap = panelWidthCap(limits, viewport);
  const current = clampPanelWidth(value ?? measured ?? min, min, cap);

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    // `detail` is 0 on pointerdown in Chromium/WebView2, so it cannot spot a double-click.
    // Each click of one starts and ends an empty drag; `onDoubleClick` then resets.
    if (event.button !== 0) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    endDragRef.current?.();
    const handle = event.currentTarget;
    const pointerId = event.pointerId;
    const startX = event.clientX;
    // Drag from what is on screen, so the edge does not jump under the pointer.
    const startWidth = clampPanelWidth(renderedWidth(handle) ?? current, min, cap);
    handle.classList.add("is-dragging");
    document.documentElement.classList.add("tm-panel-resizing");

    const onMove = (ev: PointerEvent) => {
      const dragCap = panelWidthCap(limits, windowWidth());
      onResizeRef.current(clampPanelWidth(startWidth + (startX - ev.clientX), min, dragCap));
    };
    const endDrag = () => {
      if (endDragRef.current !== endDrag) {
        return;
      }
      endDragRef.current = null;
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", endDrag);
      window.removeEventListener("pointercancel", endDrag);
      // Alt+Tab or an OS dialog mid-drag: the pointerup may never reach the window.
      window.removeEventListener("blur", endDrag);
      handle.removeEventListener("lostpointercapture", endDrag);
      handle.classList.remove("is-dragging");
      document.documentElement.classList.remove("tm-panel-resizing");
      try {
        if (handle.hasPointerCapture?.(pointerId)) {
          handle.releasePointerCapture(pointerId);
        }
      } catch {
        // The pointer is already gone.
      }
    };
    endDragRef.current = endDrag;
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", endDrag);
    window.addEventListener("pointercancel", endDrag);
    window.addEventListener("blur", endDrag);
    try {
      handle.setPointerCapture(pointerId);
      handle.addEventListener("lostpointercapture", endDrag);
    } catch {
      // Capture needs an active pointer. Window listeners still track the drag.
    }
  };

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    let next: number | null = null;
    switch (event.key) {
      // The handle is on the panel's left edge: Left widens, Right narrows.
      // Up/Down follow the value (width) like a slider.
      case "ArrowLeft":
      case "ArrowUp":
        next = nextKeyboardWidth(current, 1, event.shiftKey, min, cap);
        break;
      case "ArrowRight":
      case "ArrowDown":
        next = nextKeyboardWidth(current, -1, event.shiftKey, min, cap);
        break;
      case "Home":
        next = min;
        break;
      case "End":
        next = cap;
        break;
      case "Enter":
        event.preventDefault();
        onReset();
        return;
      default:
        return;
    }
    event.preventDefault();
    onResize(next);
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
      aria-valuetext={t("sidePanel.resizeValue", { px: current })}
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
