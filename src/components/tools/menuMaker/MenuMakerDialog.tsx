import { useEffect, useId, useRef, type ReactNode } from "react";
import { X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { OverlayPortal } from "../../OverlayPortal";

type MenuMakerDialogProps = {
  title: string;
  subtitle?: string;
  size?: "sm" | "ask" | "md" | "lg";
  onClose: () => void;
  footer?: ReactNode;
  children: ReactNode;
  /** A name for tests and screenshots. */
  name: string;
  /**
   * For a question that can open over any tool, another window or a run in progress: it is above
   * all of them, keeps every key from what is below, and gives the focus back there.
   */
  overAll?: boolean;
  /** The color of the tool that opened it, when that is not Menu Maker. */
  accent?: "cyan" | "amber";
};

/** A window over the screen, for a library or a step that needs room. Escape closes it. */
export function MenuMakerDialog({
  title,
  subtitle,
  size = "md",
  onClose,
  footer,
  children,
  name,
  overAll = false,
  accent = "cyan",
}: MenuMakerDialogProps) {
  const { t } = useTranslation("tools");
  const titleId = useId();
  const dialogRef = useRef<HTMLElement>(null);

  useEffect(() => {
    const before = document.activeElement;
    dialogRef.current?.focus();
    return () => {
      if (overAll && before instanceof HTMLElement && before.isConnected) {
        before.focus({ preventScroll: true });
      }
    };
  }, [overAll]);

  return (
    <OverlayPortal>
      <div className={`tm-mm-backdrop${overAll ? " is-over-all" : ""}`} role="presentation" onMouseDown={onClose}>
        <section
          ref={dialogRef}
          className={`tm-mm-dialog tm-mm-dialog--${size} tm-acc-${accent}`}
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          data-menu-maker-dialog={name}
          tabIndex={-1}
          onMouseDown={(event) => event.stopPropagation()}
          onKeyDown={(event) => {
            if (event.key === "Escape" && !event.defaultPrevented) {
              event.preventDefault();
              event.stopPropagation();
              onClose();
            } else if (overAll) {
              event.stopPropagation();
            }
          }}
        >
          <header className="tm-mm-dialog-head">
            <div>
              <h3 id={titleId}>{title}</h3>
              {subtitle ? <p>{subtitle}</p> : null}
            </div>
            <button
              type="button"
              className="tm-btn tm-btn-ghost tm-btn--sm tm-mm-icon-btn"
              onClick={onClose}
              aria-label={t("menuMaker.common.close")}
              title={t("menuMaker.common.close")}
            >
              <X size={16} strokeWidth={2} aria-hidden />
            </button>
          </header>
          <div className="tm-mm-dialog-body">{children}</div>
          {footer ? <footer className="tm-mm-dialog-foot">{footer}</footer> : null}
        </section>
      </div>
    </OverlayPortal>
  );
}
