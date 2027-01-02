import {
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
  type TransitionEvent,
} from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { useMobileBackLayer } from "../../hooks/useMobileBackLayer";
import { useTouchSwipeDownDismiss } from "../../hooks/useTouchSwipeDownDismiss";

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

/** The colour picker's sheet and a window over everything open over this one and are closed first. */
const COVERING_SHEET_SELECTOR = ".tm-cp-sheet-root, .tm-mm-backdrop.is-over-all";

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
  const requestClose = useMobileBackLayer(history && open, onClose);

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
      if (event.key !== "Escape" || document.querySelector(COVERING_SHEET_SELECTOR)) {
        return;
      }
      // The shell's Escape-to-Home listener skips handled events.
      event.preventDefault();
      requestClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open, requestClose]);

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
