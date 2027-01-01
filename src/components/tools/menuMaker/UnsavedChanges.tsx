import { useTranslation } from "react-i18next";
import type { MenuMakerLeaveGuard } from "../../../hooks/useMenuMakerLeaveGuard";
import { menuMakerErrorText } from "./messages";
import { MenuMakerDialog } from "./MenuMakerDialog";

type UnsavedActionsProps = {
  onCancel: () => void;
  onDiscard: () => void;
  onSave: () => void;
  busy?: boolean;
  /** Why the changes cannot be saved as they are. */
  problem?: string | null;
  /** The size of the buttons: small in a banner. */
  small?: boolean;
};

/** The three answers to "there are unsaved changes", wherever Menu Maker asks. */
export function UnsavedActions({
  onCancel,
  onDiscard,
  onSave,
  busy = false,
  problem = null,
  small = false,
}: UnsavedActionsProps) {
  const { t } = useTranslation("tools");
  const size = small ? " tm-btn--sm" : "";
  return (
    <>
      <button type="button" className={`tm-btn tm-btn-ghost${size}`} disabled={busy} onClick={onCancel}>
        {t("menuMaker.common.cancel")}
      </button>
      <button type="button" className={`tm-btn tm-btn-ghost${size}`} disabled={busy} onClick={onDiscard}>
        {t("menuMaker.projects.discard")}
      </button>
      <button
        type="button"
        className={`tm-btn tm-btn-primary${size}`}
        disabled={busy || problem !== null}
        title={problem ?? undefined}
        onClick={onSave}
      >
        {t("menuMaker.projects.saveFirst")}
      </button>
    </>
  );
}

/**
 * The question before the app is left with unsaved changes of Menu Maker. The app shows it over
 * whatever tool is open: the menu is kept when the user goes to another one.
 */
export function MenuMakerLeavePrompt({ guard }: { guard: MenuMakerLeaveGuard }) {
  const { t } = useTranslation(["tools", "navigation", "errors"]);
  const { asking, error, saving } = guard;
  if (!asking) {
    return null;
  }
  return (
    <MenuMakerDialog
      name="unsaved"
      size="ask"
      overAll
      title={t("tools:menuMaker.projects.unsavedTitle")}
      subtitle={t("navigation:tools.menuMaker.label")}
      onClose={guard.cancel}
      footer={
        <UnsavedActions
          onCancel={guard.cancel}
          onDiscard={guard.discard}
          onSave={guard.save}
          busy={saving}
          problem={asking.problem}
        />
      }
    >
      {asking.names.map((name) => (
        <p key={name} className="tm-mm-unsaved">
          {t("tools:menuMaker.projects.unsaved", { name })}
        </p>
      ))}
      {asking.problem ? <p className="tm-mm-hint is-warning">{asking.problem}</p> : null}
      {error !== null ? (
        <p className="tm-mm-hint is-warning" role="alert">
          {menuMakerErrorText(t, error)}
        </p>
      ) : null}
    </MenuMakerDialog>
  );
}
