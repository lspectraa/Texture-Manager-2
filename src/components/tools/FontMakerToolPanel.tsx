import { useEffect } from "react";
import { FilePlus2, FolderOpen, Play, Redo2, Save, SaveAll, Undo2, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { FONT_MAKER_QUALITIES, findFontMakerFamily } from "../../domain/fontMaker";
import type { FontMakerLeaveGuard } from "../../hooks/useFontMakerLeaveGuard";
import type { FontMakerSession } from "../../hooks/useFontMakerSession";
import { AddSlotDialog, MissingFontDialog, OpenConfigDialog, SaveConfigDialog } from "./fontMaker/ConfigDialogs";
import { EffectsPane } from "./fontMaker/EffectsPane";
import { FontPane } from "./fontMaker/FontPane";
import { FontPickerDialog } from "./fontMaker/FontPickerDialog";
import { FontStylesDialog } from "./fontMaker/FontStylesDialog";
import { GenerateDialog } from "./fontMaker/GenerateDialog";
import { StagePane } from "./fontMaker/StagePane";
import { FontMakerProvider, useFontMakerStudio, type FontMakerStudio } from "./fontMaker/studio";
import { isTextEntry, massFxHistoryShortcut } from "./massFx/LayerStyleEditor";

type FontMakerToolPanelProps = {
  /** The open session, which the app keeps while another tool is on screen. */
  session: FontMakerSession;
  /** Asks about unsaved changes before a session is replaced. The app shows the question. */
  guard: FontMakerLeaveGuard;
};

function Dialogs({ studio }: { studio: FontMakerStudio }) {
  const { dialog, info, config, entry } = studio;
  if (!dialog || !info || !config) {
    return null;
  }
  switch (dialog.type) {
    case "open":
      return <OpenConfigDialog />;
    case "saveAs":
      return (
        <SaveConfigDialog
          config={config}
          file={studio.file}
          info={info}
          onSaved={(saved, file) => {
            studio.savedAs(saved, file);
            studio.closeDialog();
          }}
          onClose={studio.closeDialog}
        />
      );
    case "addSlot":
      return <AddSlotDialog />;
    case "generate":
      return <GenerateDialog />;
    case "fonts":
      return entry ? (
        <FontPickerDialog
          families={info.families}
          current={entry.font.family}
          sample={entry.sampleText}
          onChoose={(family) => {
            // The weight and the slant the font had stay where the new family has them too.
            const kept = family.styles.some(
              (style) => style.weight === entry.font.weight && style.italic === entry.font.italic,
            );
            studio.edit({
              font: kept
                ? { ...entry.font, family: family.name }
                : { family: family.name, weight: 400, italic: false },
            });
            studio.closeDialog();
          }}
          onClose={studio.closeDialog}
        />
      ) : null;
    case "missing":
      // Another font to ask about is another window.
      return <MissingFontDialog key={dialog.slot} slot={dialog.slot} />;
    case "styles":
      return <FontStylesDialog />;
    default:
      return null;
  }
}

/**
 * Font Maker (tm2-028): makes the game's bitmap fonts from fonts installed on the computer, with
 * the layer effects of Mass FX. One session holds bigFont, goldFont and chatFont, each with a
 * font, a size and effects of its own; one run writes them all at SD, HD and UHD. The session is
 * saved as a config file, to go on with another day.
 *
 * ADR-003: Font Maker is an interactive tool with dedicated invokes, not a batch operation.
 * See docs/adrs/003-batch-vs-dedicated-invokes.md
 * ADR-004: desktop only, as Menu Maker is. See docs/adrs/004-menu-maker-desktop-only-engine.md
 */
export function FontMakerToolPanel({ session, guard }: FontMakerToolPanelProps) {
  const { t } = useTranslation("tools");
  const studio = useFontMakerStudio(session, guard);
  const { status, config, entry, history, info, notice, saveState } = studio;
  const dialogOpen = studio.dialog !== null;
  const { undo, redo, save } = studio;

  // Ctrl+Z, Ctrl+Shift+Z and Ctrl+Y undo and redo the session, Ctrl+S saves it. Typing in a field
  // keeps its own undo, and a window over the screen takes the keys for itself.
  useEffect(() => {
    if (dialogOpen || !config) {
      return;
    }
    const onKey = (event: KeyboardEvent): void => {
      const step = massFxHistoryShortcut(event);
      if (step) {
        event.preventDefault();
        if (step === "undo") {
          undo();
        } else {
          redo();
        }
        return;
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
        event.preventDefault();
        // A number typed beside a slider counts once its field is left, so leave it first.
        const field = document.activeElement;
        if (field instanceof HTMLElement && isTextEntry(field)) {
          field.blur();
          field.focus();
        }
        void save();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [dialogOpen, config, undo, redo, save]);

  const tool = "tm-btn tm-btn-ghost tm-btn--sm";
  let body;
  if (status === "loading") {
    body = <p className="tm-mm-empty tm-mm-fill">{t("fontMaker.loading")}</p>;
  } else if (status === "unavailable" || status === "error" || !config || !entry || !info) {
    body = (
      <div className="tm-mm-start" role="status">
        <h3>{t(status === "error" ? "fontMaker.unavailable.errorTitle" : "fontMaker.unavailable.title")}</h3>
        <p>{status === "error" ? studio.statusText : t("fontMaker.unavailable.body")}</p>
      </div>
    );
  } else {
    const count = config.fonts.length;
    const qualities = FONT_MAKER_QUALITIES.map((quality) => t(`fontMaker.qualities.${quality}`)).join(" · ");
    const family = findFontMakerFamily(info.families, entry.font.family);
    body = (
      <>
        <header className="tm-fm-bar" role="toolbar" aria-label={t("fontMaker.bar.aria")}>
          <div className="tm-fm-bar-group">
            <button type="button" className={tool} data-bar="new" onClick={() => void studio.newConfig()}>
              <FilePlus2 size={14} strokeWidth={2} aria-hidden />
              {t("fontMaker.bar.new")}
            </button>
            <button type="button" className={tool} data-bar="open" onClick={() => studio.openDialog({ type: "open" })}>
              <FolderOpen size={14} strokeWidth={2} aria-hidden />
              {t("fontMaker.bar.open")}
            </button>
            <button
              type="button"
              className={tool}
              data-bar="save"
              disabled={saveState === "saved" || studio.saving}
              onClick={() => void save()}
              title={`${t("fontMaker.bar.saveHint")} (${t("menuMaker.bar.saveShortcut")})`}
            >
              <Save size={14} strokeWidth={2} aria-hidden />
              {t("fontMaker.bar.save")}
            </button>
            <button
              type="button"
              className={tool}
              data-bar="save-as"
              onClick={() => studio.openDialog({ type: "saveAs" })}
            >
              <SaveAll size={14} strokeWidth={2} aria-hidden />
              {t("fontMaker.bar.saveAs")}
            </button>
            <button
              type="button"
              className={`${tool} tm-fm-icon-btn`}
              disabled={history.past.length === 0}
              onClick={undo}
              aria-label={t("massFx.undo")}
              title={`${t("massFx.undo")} (${t("massFx.undoShortcut")})`}
            >
              <Undo2 size={14} strokeWidth={2} aria-hidden />
            </button>
            <button
              type="button"
              className={`${tool} tm-fm-icon-btn`}
              disabled={history.future.length === 0}
              onClick={redo}
              aria-label={t("massFx.redo")}
              title={`${t("massFx.redo")} (${t("massFx.redoShortcut")})`}
            >
              <Redo2 size={14} strokeWidth={2} aria-hidden />
            </button>
            <span className="tm-fm-bar-hint">{t("fontMaker.bar.hint")}</span>
          </div>
          <div className="tm-fm-bar-group">
            <span className="tm-fm-chip is-accent" data-bar="summary">
              {t("fontMaker.bar.summary", { count, qualities })}
            </span>
            <button
              type="button"
              className="tm-btn tm-btn-primary tm-btn--sm"
              data-bar="generate"
              onClick={() => studio.openDialog({ type: "generate" })}
            >
              <Play size={14} strokeWidth={2} aria-hidden />
              {t("fontMaker.bar.generate")}
            </button>
          </div>
        </header>

        {notice ? (
          <div className={`tm-mm-banner is-${notice.tone}`} role={notice.tone === "error" ? "alert" : "status"}>
            <p>{notice.text}</p>
            <button
              type="button"
              className={`${tool} tm-fm-icon-btn`}
              onClick={() => studio.setNotice(null)}
              aria-label={t("menuMaker.common.dismiss")}
            >
              <X size={14} strokeWidth={2} aria-hidden />
            </button>
          </div>
        ) : null}

        <div className="tm-fm-body">
          <FontPane />
          <StagePane />
          <EffectsPane />
        </div>

        <footer className="tm-fm-status" aria-live="polite">
          <span className="tm-fm-status-main">
            <i className="tm-fm-status-dot" aria-hidden="true" />
            {t("fontMaker.status.session", { count })}
            {" · "}
            {t("fontMaker.status.editing", { slot: entry.slot, font: family?.name ?? entry.font.family })}
            {saveState === "unsaved" ? ` · ${t("fontMaker.status.unsaved")}` : ""}
          </span>
          <span className="tm-fm-status-end">{t("fontMaker.status.written", { qualities })}</span>
        </footer>
      </>
    );
  }

  return (
    <FontMakerProvider value={studio}>
      <div className="tm-pc-page tm-fm" data-testid="font-maker" data-status={status} data-save-state={saveState}>
        {body}
      </div>
      <Dialogs studio={studio} />
    </FontMakerProvider>
  );
}
