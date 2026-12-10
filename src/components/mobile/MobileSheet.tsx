import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
  type TransitionEvent,
} from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { useTouchSwipeDownDismiss } from "../../hooks/useTouchSwipeDownDismiss";
import {
  armStrictHistoryRemount,
  claimStrictHistoryRemount,
  isDiscardingMobileHistory,
  noteMobileHistoryPop,
  popMobileHistory,
  popMobileHistoryIfTop,
  pushMobileHistory,
  strictHistoryRemountPending,
} from "../../utils/mobileHistory";

export type MobileSheetSize = "default" | "half";

export type MobileSheetProps = {
  open: boolean;
  title: string;
  /** Mono accent kicker above the title (mock `.sheet .kicker`, e.g. the tool name). */
  kicker?: string;
  onClose: () => void;
  children: ReactNode;
  /** Optional footer actions below the scrolling body. */
  footer?: ReactNode;
  className?: string;
  /** `half` keeps more of the page visible (inspector / colors). */
  size?: MobileSheetSize;
  /**
   * When false, the dimming layer is omitted so a parent can own a shared
   * backdrop (Icon Editor tab switches).
   */
  showBackdrop?: boolean;
  /** Swipe down anywhere on the sheet to dismiss (mobile WebView touch). */
  swipeToDismiss?: boolean;
  /**
   * Push a shared `sheet` history entry while open so Android Back closes this
   * sheet instead of leaving the tool. Leave this off for sheets that already
   * own a token (`icon-sheet`, report `drawer`).
   */
  history?: boolean;
};

const SHEET_EXIT_MS = 320;

/**
 * Android bottom sheet (mock `.sheet`, SPEC §5.5): scrim, 24px top radius, glass,
 * handle, mono kicker, italic title and a scrolling body. Fixed overlay, so it never
 * adds page scroll height. Closes on scrim tap, swipe down or Escape.
 * Desktop callers should not mount this — gate with isMobileShell().
 */
export function MobileSheet({
  open,
  title,
  kicker,
  onClose,
  children,
  footer,
  className = "",
  size = "default",
  showBackdrop = true,
  swipeToDismiss = true,
  history = false,
}: MobileSheetProps) {
  const { t } = useTranslation("navigation");
  const titleId = useId();
  const sheetRef = useRef<HTMLElement | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const [mounted, setMounted] = useState(open);
  const [entered, setEntered] = useState(false);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const historyRef = useRef(history);
  historyRef.current = history;
  const historyIdRef = useRef<number | null>(null);

  const requestClose = useCallback((): void => {
    if (historyRef.current && historyIdRef.current !== null) {
      historyIdRef.current = null;
      popMobileHistory();
    }
    onCloseRef.current();
  }, []);

  const { surfaceRef, swiping, style: swipeStyle } = useTouchSwipeDownDismiss({
    enabled: open && entered && swipeToDismiss,
    onDismiss: requestClose,
    scrollContainerRef: bodyRef,
  });

  const setSheetRef = (node: HTMLElement | null): void => {
    sheetRef.current = node;
    surfaceRef.current = node;
  };

  useEffect(() => {
    if (open) {
      setMounted(true);
      const frame = window.requestAnimationFrame(() => {
        window.requestAnimationFrame(() => setEntered(true));
      });
      return () => window.cancelAnimationFrame(frame);
    }
    setEntered(false);
    return undefined;
  }, [open]);

  useEffect(() => {
    if (!open) {
      return undefined;
    }
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== "Escape") {
        return;
      }
      // The shell's Escape-to-Home listener skips handled events.
      event.preventDefault();
      requestClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open, requestClose]);

  useEffect(() => {
    if (!history || !open) {
      return undefined;
    }
    const claimed = claimStrictHistoryRemount("sheet");
    const id = claimed ?? pushMobileHistory("sheet");
    historyIdRef.current = id;

    const onPopState = (event: PopStateEvent): void => {
      if (historyIdRef.current === null) {
        return;
      }
      const landed = window.history.state as { id?: number } | null;
      // A layer pushed above this sheet (the report drawer) was popped.
      if (!isDiscardingMobileHistory() && landed?.id === historyIdRef.current) {
        return;
      }
      historyIdRef.current = null;
      if (isDiscardingMobileHistory()) {
        return;
      }
      event.stopImmediatePropagation();
      noteMobileHistoryPop();
      onCloseRef.current();
    };
    window.addEventListener("popstate", onPopState, true);
    return () => {
      window.removeEventListener("popstate", onPopState, true);
      const pushedId = historyIdRef.current;
      historyIdRef.current = null;
      if (pushedId === null || isDiscardingMobileHistory()) {
        return;
      }
      armStrictHistoryRemount(pushedId);
      queueMicrotask(() => {
        if (!strictHistoryRemountPending(pushedId) || isDiscardingMobileHistory()) {
          return;
        }
        popMobileHistoryIfTop(pushedId);
      });
    };
  }, [history, open]);

  // Unmount after the slide-out; the timeout covers reduced motion / missed events.
  useEffect(() => {
    if (open || entered || !mounted) {
      return;
    }
    const timeout = window.setTimeout(() => setMounted(false), SHEET_EXIT_MS);
    return () => window.clearTimeout(timeout);
  }, [entered, mounted, open]);

  const onSheetTransitionEnd = (event: TransitionEvent<HTMLElement>): void => {
    if (event.target !== sheetRef.current || event.propertyName !== "transform") {
      return;
    }
    if (!open) {
      setMounted(false);
    }
  };

  if (typeof document === "undefined" || !mounted) {
    return null;
  }

  return createPortal(
    <div
      className={`tm-m-sheet-root${entered && open ? " is-open" : ""}${
        size === "half" ? " is-half" : ""
      }${showBackdrop ? "" : " no-backdrop"}${swiping ? " is-swiping" : ""}${
        className ? ` ${className}` : ""
      }`}
      aria-hidden={!open}
    >
      {showBackdrop ? (
        <button
          type="button"
          className="tm-m-sheet-back"
          aria-label={t("mobile.closeSheetAria")}
          tabIndex={open ? 0 : -1}
          onClick={() => {
            if (open) {
              requestClose();
            }
          }}
        />
      ) : null}
      <section
        ref={setSheetRef}
        className="tm-m-sheet"
        style={swipeStyle}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onTransitionEnd={onSheetTransitionEnd}
      >
        <span className="tm-m-sheet-corners" aria-hidden="true">
          <i className="tl" />
          <i className="tr" />
          <i className="bl" />
          <i className="br" />
        </span>
        <div className="tm-m-sheet-handle" aria-hidden="true" />
        {kicker ? <p className="tm-m-kicker">{kicker}</p> : null}
        <h2 id={titleId} className="tm-m-sheet-title">
          {title}
        </h2>
        <div className="tm-m-sheet-body" ref={bodyRef}>
          {children}
        </div>
        {footer ? <footer className="tm-m-sheet-footer">{footer}</footer> : null}
      </section>
    </div>,
    document.body,
  );
}
