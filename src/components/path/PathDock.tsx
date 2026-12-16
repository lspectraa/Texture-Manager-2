import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { useTranslation } from "react-i18next";
import { AppTooltip } from "../AppTooltip";
import { PATH_DOCK_TOOLS } from "../../config/pathHome";
import { getToolAccent, isUpcomingTool, type AppToolId } from "../../config/toolNavigation";
import { dockContentNeedsArrows } from "./dockOverflow";
import { DOCK_HOME_ICON_MARKUP, DOCK_SETTINGS_ICON_MARKUP, PATH_TOOL_ICON_MARKUP } from "./pathArt";

export type PathDockTarget = "home" | "settings" | AppToolId;

type PathDockProps = {
  /** Current page. */
  current: "home" | "settings" | "about" | AppToolId;
  /** Highlighted tool: the home preview on Home, else the open tool. */
  activeTool: AppToolId | null;
  onNavigate: (target: PathDockTarget) => void;
  /** Hover / focus preview — only wired on Home. */
  onPreview?: (toolId: AppToolId) => void;
  entering?: boolean;
};

/** Pointer travel (px) before a press on the strip becomes a drag-scroll instead of a click. */
const DRAG_THRESHOLD_PX = 4;
/** Arrow buttons page the strip by this many chips. */
const ARROW_PAGE_ITEMS = 3;
/** Scroll-edge tolerance (px) before an arrow / fade is considered active. */
const EDGE_EPSILON_PX = 2;

function prefersReducedMotion(): boolean {
  return window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
}

/**
 * PC bottom dock (SPEC §5.2): Home pinned left, scrolling tool chips (arrows, drag, wheel),
 * Settings pinned right. No wash above it — a hairline rim only. Not rendered on Android.
 */
export function PathDock({ current, activeTool, onNavigate, onPreview, entering }: PathDockProps) {
  const { t, i18n } = useTranslation("navigation");
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const overflowsRef = useRef(false);
  const [edges, setEdges] = useState({ left: false, right: false });
  const [overflows, setOverflows] = useState(false);
  const [dragging, setDragging] = useState(false);
  const dragRef = useRef<{ pointerId: number; startX: number; startLeft: number; moved: boolean } | null>(
    null,
  );
  const suppressClickRef = useRef(false);
  const firstScrollRef = useRef(true);

  const updateEdges = useCallback(() => {
    const scroller = scrollerRef.current;
    if (!scroller) {
      return;
    }
    const max = Math.max(0, scroller.scrollWidth - scroller.clientWidth);
    const left = scroller.scrollLeft;
    setEdges((previous) => {
      const next = { left: left > EDGE_EPSILON_PX, right: left < max - EDGE_EPSILON_PX };
      return previous.left === next.left && previous.right === next.right ? previous : next;
    });

    const dock = scroller.closest(".tm-dock");
    let arrowBudget = 0;
    if (overflowsRef.current && dock) {
      const gap = Number.parseFloat(getComputedStyle(dock).columnGap) || 0;
      dock.querySelectorAll<HTMLElement>(".tm-dock-arrow").forEach((arrow) => {
        if (arrow.offsetWidth > 0) {
          arrowBudget += arrow.offsetWidth + gap;
        }
      });
    }
    const needs = dockContentNeedsArrows({
      scrollWidth: scroller.scrollWidth,
      clientWidth: scroller.clientWidth,
      arrowBudget,
    });
    if (needs !== overflowsRef.current) {
      overflowsRef.current = needs;
      setOverflows(needs);
    }
  }, []);

  useLayoutEffect(() => {
    updateEdges();
    const scroller = scrollerRef.current;
    if (!scroller || typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", updateEdges);
      return () => window.removeEventListener("resize", updateEdges);
    }
    const observer = new ResizeObserver(updateEdges);
    observer.observe(scroller);
    // The scroller box can stay the same while its content changes width (light
    // chips flex 76-104px, dark chips are fixed), e.g. on a theme switch. Watch
    // the chips too, so scrollWidth changes re-run the edge / arrow check.
    scroller.querySelectorAll<HTMLElement>(".tm-dock-item").forEach((chip) => {
      observer.observe(chip);
    });
    let cancelled = false;
    const fontsReady = document.fonts?.ready;
    if (fontsReady) {
      void fontsReady.then(() => {
        if (!cancelled) {
          updateEdges();
        }
      });
    }
    return () => {
      cancelled = true;
      observer.disconnect();
    };
  }, [updateEdges, overflows]);

  // Labels change with the language; re-check once the new text has laid out.
  useEffect(() => {
    let frame = 0;
    const onLanguageChanged = () => {
      window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(updateEdges);
    };
    i18n.on("languageChanged", onLanguageChanged);
    return () => {
      window.cancelAnimationFrame(frame);
      i18n.off("languageChanged", onLanguageChanged);
    };
  }, [i18n, updateEdges]);

  // Center the active chip when the page changes (mock scrollDockTo on select). Hover
  // previews must not scroll, or the strip would slide under the pointer.
  const activeToolRef = useRef(activeTool);
  activeToolRef.current = activeTool;
  useEffect(() => {
    const scroller = scrollerRef.current;
    const target = activeToolRef.current;
    if (!scroller || !target) {
      return;
    }
    const chip = scroller.querySelector<HTMLElement>(`[data-tool-id="${target}"]`);
    if (!chip) {
      return;
    }
    const left = chip.offsetLeft - (scroller.clientWidth - chip.offsetWidth) / 2;
    const instant = firstScrollRef.current || prefersReducedMotion();
    firstScrollRef.current = false;
    scroller.scrollTo({ left: Math.max(0, left), behavior: instant ? "auto" : "smooth" });
  }, [current]);

  // Vertical wheel scrolls the strip sideways (non-passive so the page does not scroll).
  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) {
      return;
    }
    const onWheel = (event: WheelEvent) => {
      if (Math.abs(event.deltaY) >= Math.abs(event.deltaX) && scroller.scrollWidth > scroller.clientWidth) {
        event.preventDefault();
        scroller.scrollLeft += event.deltaY;
      }
    };
    scroller.addEventListener("wheel", onWheel, { passive: false });
    return () => scroller.removeEventListener("wheel", onWheel);
  }, []);

  const pageBy = (direction: -1 | 1) => {
    const scroller = scrollerRef.current;
    if (!scroller) {
      return;
    }
    const chip = scroller.querySelector<HTMLElement>(".tm-dock-item");
    if (!chip) {
      return;
    }
    // Chip width + flex gap, read from layout so CSS stays the single source.
    const gap = Number.parseFloat(getComputedStyle(scroller).columnGap) || 0;
    const step = chip.getBoundingClientRect().width + gap;
    scroller.scrollBy({
      left: direction * step * ARROW_PAGE_ITEMS,
      behavior: prefersReducedMotion() ? "auto" : "smooth",
    });
  };

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    // A new press is never the click that ended an earlier drag.
    suppressClickRef.current = false;
    if (event.pointerType !== "mouse" || event.button !== 0) {
      return;
    }
    const scroller = scrollerRef.current;
    if (!scroller) {
      return;
    }
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startLeft: scroller.scrollLeft,
      moved: false,
    };
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    const scroller = scrollerRef.current;
    if (!drag || !scroller || drag.pointerId !== event.pointerId) {
      return;
    }
    const delta = event.clientX - drag.startX;
    if (!drag.moved && Math.abs(delta) < DRAG_THRESHOLD_PX) {
      return;
    }
    if (!drag.moved) {
      drag.moved = true;
      setDragging(true);
      scroller.setPointerCapture(event.pointerId);
    }
    scroller.scrollLeft = drag.startLeft - delta;
  };

  const endDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) {
      return;
    }
    dragRef.current = null;
    setDragging(false);
    if (!drag.moved) {
      return;
    }
    const scroller = scrollerRef.current;
    if (scroller?.hasPointerCapture?.(event.pointerId)) {
      scroller.releasePointerCapture(event.pointerId);
    }
    // Only a pointerup is followed by a click, and only by the one dispatched right
    // after it. pointercancel / lostpointercapture never are, so they must not arm
    // the suppression, and the timeout drops it if no click comes at all.
    if (event.type === "pointerup") {
      suppressClickRef.current = true;
      window.setTimeout(() => {
        suppressClickRef.current = false;
      }, 0);
    }
  };

  const onHome = current === "home";
  const onSettings = current === "settings";

  return (
    <nav
      className={`tm-dock${entering ? " is-entering" : ""}`}
      aria-label={t("dock.aria")}
      data-tool-acc={activeTool ? getToolAccent(activeTool) : undefined}
    >
      <button
        type="button"
        className={`tm-dock-item tm-dock-home${onHome ? " is-here" : ""}`}
        aria-current={onHome ? "page" : undefined}
        onClick={() => onNavigate("home")}
      >
        <span className="tm-dock-ico" aria-hidden="true">
          <svg viewBox="0 0 24 24" dangerouslySetInnerHTML={{ __html: DOCK_HOME_ICON_MARKUP }} />
        </span>
        <span className="tm-dock-lab">{t("home")}</span>
      </button>
      {overflows ? (
        <button
          type="button"
          className="tm-dock-arrow"
          aria-label={t("dock.scrollPrevAria")}
          disabled={!edges.left}
          onClick={() => pageBy(-1)}
        >
          {"‹"}
        </button>
      ) : null}
      <div
        className={`tm-dock-viewport${edges.left ? " show-left" : ""}${edges.right ? " show-right" : ""}`}
      >
        <div className="tm-dock-fade left" aria-hidden="true" />
        <div
          ref={scrollerRef}
          className={`tm-dock-scroller${dragging ? " is-dragging" : ""}`}
          onScroll={updateEdges}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          onLostPointerCapture={endDrag}
          onClickCapture={(event) => {
            if (suppressClickRef.current) {
              suppressClickRef.current = false;
              event.preventDefault();
              event.stopPropagation();
            }
          }}
        >
          {PATH_DOCK_TOOLS.map(({ tool, accent }) => {
            const isOn = tool.id === activeTool;
            const upcoming = isUpcomingTool(tool.id);
            const fullLabel = t(tool.label);
            const dockLabel = t(tool.dockLabel ?? tool.label);
            return (
              <AppTooltip key={tool.id} label={fullLabel} className="tm-dock-tip" placement="bottom">
                <button
                  type="button"
                  data-tool-id={tool.id}
                  className={`tm-dock-item tm-acc-${accent}${isOn ? " is-on" : ""}`}
                  aria-current={isOn && current === tool.id ? "page" : undefined}
                  aria-label={fullLabel !== dockLabel ? fullLabel : undefined}
                  disabled={upcoming}
                  onPointerEnter={onPreview ? () => onPreview(tool.id) : undefined}
                  onFocus={onPreview ? () => onPreview(tool.id) : undefined}
                  onClick={() => onNavigate(tool.id)}
                >
                  <span className="tm-dock-ico" aria-hidden="true">
                    <svg
                      viewBox="0 0 24 24"
                      dangerouslySetInnerHTML={{ __html: PATH_TOOL_ICON_MARKUP[tool.id] }}
                    />
                  </span>
                  <span className="tm-dock-lab">{dockLabel}</span>
                </button>
              </AppTooltip>
            );
          })}
        </div>
        <div className="tm-dock-fade right" aria-hidden="true" />
      </div>
      {overflows ? (
        <button
          type="button"
          className="tm-dock-arrow"
          aria-label={t("dock.scrollNextAria")}
          disabled={!edges.right}
          onClick={() => pageBy(1)}
        >
          {"›"}
        </button>
      ) : null}
      <button
        type="button"
        className={`tm-dock-item tm-dock-settings${onSettings ? " is-here" : ""}`}
        aria-current={onSettings ? "page" : undefined}
        onClick={() => onNavigate("settings")}
      >
        <span className="tm-dock-ico" aria-hidden="true">
          <svg viewBox="0 0 24 24" dangerouslySetInnerHTML={{ __html: DOCK_SETTINGS_ICON_MARKUP }} />
        </span>
        <span className="tm-dock-lab">{t("settings")}</span>
      </button>
    </nav>
  );
}
