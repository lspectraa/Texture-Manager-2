import { useTranslation } from "react-i18next";
import { FONT_MAKER_MAIN_SLOTS, fontMakerSaveState } from "../../../domain/fontMaker";
import type { FontMakerLeaveGuard } from "../../../hooks/useFontMakerLeaveGuard";
import type { FontMakerSession } from "../../../hooks/useFontMakerSession";
import { MenuMakerDialog } from "../menuMaker/MenuMakerDialog";
import { SaveConfigDialog } from "./ConfigDialogs";
import { fontMakerErrorText } from "./messages";

/**
 * The config file of the session and where the session stands with it, for the tool's header.
 * It is the app that shows it, beside the tool's name: the session is the app's.
 */
export function FontMakerConfigPill({ session }: { session: FontMakerSession }) {
  const { t } = useTranslation("tools");
  const { history, info } = session;
  if (!history.present || !info) {
    return null;
  }
  const state = fontMakerSaveState(history);
  return (
    <div className="tm-fm-config" data-config-state={state} role="status">
      <span className="tm-fm-config-lab">{t("fontMaker.config.label")}</span>
      <b title={history.file?.path}>
        {history.file?.name ?? t("fontMaker.config.untitled", { extension: info.configExtension })}
      </b>
      <span className={`tm-fm-config-state is-${state}`}>
        {state === "unsaved" ? <i className="tm-fm-dot" aria-hidden="true" /> : null}
        {t(`fontMaker.config.states.${state}`)}
      </span>
    </div>
  );
}

type FontMakerLeavePromptProps = { session: FontMakerSession; guard: FontMakerLeaveGuard };

/**
 * The question before a session with unsaved changes is lost: Cancel, Don't Save or Save, as
 * Menu Maker asks it. The app shows it over whatever tool is open. A session that was never
 * saved is given a file first, in the window that Save As opens.
 */
export function FontMakerLeavePrompt({ session, guard }: FontMakerLeavePromptProps) {
  const { t } = useTranslation(["tools", "navigation", "errors"]);
  const { asking, error, saving, naming } = guard;
  const { history, info } = session;
  if (!asking) {
    return null;
  }
  const slots = asking.slots.join(", ");
  const body =
    asking.name !== null
      ? slots
        ? t("tools:fontMaker.unsaved.named", { name: asking.name, slots })
        : t("tools:fontMaker.unsaved.namedNoSlots", { name: asking.name })
      : slots
        ? t("tools:fontMaker.unsaved.untitled", { slots })
        : t("tools:fontMaker.unsaved.untitledNoSlots");
  return (
    <>
      <MenuMakerDialog
        name="font-maker-unsaved"
        size="ask"
        overAll
        title={t(`tools:fontMaker.unsaved.titles.${asking.reason}`)}
        subtitle={t("navigation:tools.fontMaker.label")}
        onClose={guard.cancel}
        footer={
          <>
            <button type="button" className="tm-btn tm-btn-ghost" disabled={saving} onClick={guard.cancel}>
              {t("tools:menuMaker.common.cancel")}
            </button>
            <button
              type="button"
              className="tm-btn tm-btn-ghost"
              disabled={saving}
              data-unsaved="discard"
              onClick={guard.discard}
            >
              {t("tools:fontMaker.unsaved.dontSave")}
            </button>
            <button
              type="button"
              className="tm-btn tm-btn-primary"
              disabled={saving}
              data-unsaved="save"
              onClick={guard.save}
            >
              {t("tools:fontMaker.bar.save")}
            </button>
          </>
        }
      >
        <p className="tm-mm-unsaved">{body}</p>
        {asking.reason === "new" ? (
          <div className="tm-fm-store">
            <span className="tm-fm-lab">
              <span>{t("tools:fontMaker.unsaved.newStartsWith")}</span>
            </span>
            <div className="tm-fm-row">
              {FONT_MAKER_MAIN_SLOTS.map((slot) => (
                <span key={slot} className="tm-fm-chip">
                  <b>{slot}</b>
                </span>
              ))}
            </div>
            <p>{t("tools:fontMaker.unsaved.levelFontsNotIncluded")}</p>
          </div>
        ) : null}
        {error !== null ? (
          <p className="tm-mm-hint is-warning" role="alert">
            {fontMakerErrorText(t, error)}
          </p>
        ) : null}
      </MenuMakerDialog>
      {naming && history.present && info ? (
        <SaveConfigDialog
          config={history.present}
          file={history.file}
          info={info}
          overAll
          onSaved={guard.named}
          onClose={guard.stopNaming}
        />
      ) : null}
    </>
  );
}
