import { useEffect, useId, useRef, type FormEvent, type ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { useTranslation } from "react-i18next";
import { isMobileShell } from "../../../utils/platform";
import { OverlayPortal } from "../../OverlayPortal";

type PackLibraryDialogProps = {
  title: string;
  description: string;
  confirmLabel: string;
  confirmIcon: LucideIcon;
  /** Red confirm button, for an action that replaces files. */
  danger?: boolean;
  confirmDisabled?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  children?: ReactNode;
};

/** Confirm step of a pack library action, in the look of the delete confirmation. */
export function PackLibraryDialog({
  title,
  description,
  confirmLabel,
  confirmIcon: ConfirmIcon,
  danger = false,
  confirmDisabled = false,
  onConfirm,
  onCancel,
  children,
}: PackLibraryDialogProps) {
  const { t } = useTranslation("common");
  const titleId = useId();
  const formRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    // On a phone this would open the keyboard over the dialog.
    if (isMobileShell()) {
      return;
    }
    const input = formRef.current?.querySelector("input");
    if (input) {
      input.focus();
      input.select();
    } else {
      formRef.current?.querySelector("button")?.focus();
    }
  }, []);

  const onSubmit = (event: FormEvent): void => {
    event.preventDefault();
    if (!confirmDisabled) {
      onConfirm();
    }
  };

  return (
    <OverlayPortal inline={isMobileShell()}>
      <div
        className="tm-icon-editor-confirm-dialog-backdrop"
        role="presentation"
        onClick={onCancel}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            onCancel();
          }
        }}
      >
        <form
          ref={formRef}
          className="tm-icon-editor-confirm-dialog tm-pack-library-dialog"
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          onClick={(event) => event.stopPropagation()}
          onSubmit={onSubmit}
        >
          <h3 id={titleId}>{title}</h3>
          <p>{description}</p>
          {children}
          <div className="tm-icon-editor-confirm-dialog-actions">
            <button type="button" onClick={onCancel}>
              {t("cancel")}
            </button>
            <button
              type="submit"
              className={`tm-icon-editor-confirm-dialog-primary ${
                danger ? "tm-pack-library-delete-confirm" : "tm-pack-library-dialog-confirm"
              }`}
              disabled={confirmDisabled}
            >
              <ConfirmIcon size={14} />
              {confirmLabel}
            </button>
          </div>
        </form>
      </div>
    </OverlayPortal>
  );
}
