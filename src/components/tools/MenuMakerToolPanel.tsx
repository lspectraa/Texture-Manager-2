import { useEffect } from "react";
import {
  BookOpenText,
  FolderOpen,
  Images,
  Layers,
  Play,
  Plus,
  Redo2,
  Save,
  ScrollText,
  Undo2,
  X,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { MENU_MAKER_MAX_NAME } from "../../domain/menuMakerScopes";
import type { MenuMakerSession } from "../../hooks/useMenuMakerSession";
import { isTextEntry, massFxHistoryShortcut } from "./massFx/LayerStyleEditor";
import { CreditsDialog } from "./menuMaker/CreditsDialog";
import { FontPickerDialog } from "./menuMaker/FontPickerDialog";
import { GenerateDialog } from "./menuMaker/GenerateDialog";
import { GroupDialog } from "./menuMaker/GroupDialog";
import { Inspector } from "./menuMaker/Inspector";
import { LibraryDialog } from "./menuMaker/LibraryDialog";
import { PreviewPane } from "./menuMaker/PreviewPane";
import { ProjectsDialog, SourceDialog } from "./menuMaker/ProjectDialogs";
import { ScopeTree } from "./menuMaker/ScopeTree";
import { StylesDialog } from "./menuMaker/StylesDialog";
import { SymbolPickerDialog } from "./menuMaker/SymbolPickerDialog";
import { MenuMakerProvider, useMenuMakerStudio, type MenuMakerStudio } from "./menuMaker/studio";

type MenuMakerToolPanelProps = {
  /** The open menu, which the app keeps while another tool is on screen. */
  session: MenuMakerSession;
  /** Whether the app knows a Geometry Dash install, to offer it as a menu's source. */
  geometryDashFound: boolean;
};

function Dialogs({ studio, gameFound }: { studio: MenuMakerStudio; gameFound: boolean }) {
  const { dialog } = studio;
  switch (dialog?.type) {
    case "projects":
      return <ProjectsDialog gameFound={gameFound} />;
    case "source":
      return <SourceDialog gameFound={gameFound} />;
    case "library":
      // Another kind or another setting to choose for is another window.
      return <LibraryDialog key={`${dialog.kind}-${dialog.pick?.path.join(".") ?? ""}`} kind={dialog.kind} pick={dialog.pick} />;
    case "symbols":
      return <SymbolPickerDialog />;
    case "fonts":
      return <FontPickerDialog />;
    case "styles":
      return <StylesDialog />;
    case "generate":
      return <GenerateDialog />;
    case "credits":
      return <CreditsDialog />;
    case "group":
      return <GroupDialog key={dialog.id ?? "new"} id={dialog.id} />;
    default:
      return null;
  }
}

/**
 * Menu Maker (tm2-026): makes a pack's menu buttons from the user's templates, with a symbol or
 * a label put on each and layer effects on both. One screen: the scopes on the left, the
 * buttons in the middle, the settings of the chosen scope on the right.
 *
 * ADR-003: Menu Maker is an interactive tool with dedicated invokes, not a batch operation.
 * See docs/adrs/003-batch-vs-dedicated-invokes.md
 * ADR-004: desktop only. See docs/adrs/004-menu-maker-desktop-only-engine.md
 */
export function MenuMakerToolPanel({ session, geometryDashFound }: MenuMakerToolPanelProps) {
  const { t } = useTranslation("tools");
  const studio = useMenuMakerStudio(session);
  const { project, status, history, dirty, buttons, sourceInfo, notice } = studio;
  const dialogOpen = studio.dialog !== null;
  const { undo, redo, saveProject } = studio;

  // Ctrl+Z, Ctrl+Shift+Z and Ctrl+Y undo and redo the menu, Ctrl+S saves it. Typing in a field
  // keeps its own undo, and a window over the screen takes the keys for itself.
  useEffect(() => {
    if (dialogOpen || !project) {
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
        // A number typed beside a colored slider counts once its field is left, so leave it first.
        const field = document.activeElement;
        if (field instanceof HTMLElement && isTextEntry(field)) {
          field.blur();
          field.focus();
        }
        void saveProject();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [dialogOpen, project, undo, redo, saveProject]);

  const generated = buttons.filter((entry) => entry.outcome.kind === "generate").length;
  const tool = "tm-btn tm-btn-ghost tm-btn--sm";

  let body;
  if (status === "loading") {
    body = <p className="tm-mm-empty tm-mm-fill">{t("menuMaker.common.loading")}</p>;
  } else if (status === "unavailable" || status === "error") {
    body = (
      <div className="tm-mm-start" role="status">
        <h3>{t(status === "unavailable" ? "menuMaker.unavailable.title" : "menuMaker.unavailable.errorTitle")}</h3>
        <p>{status === "unavailable" ? t("menuMaker.unavailable.body") : studio.statusText}</p>
      </div>
    );
  } else if (!project) {
    body = (
      <div className="tm-mm-start">
        <h3>{t("menuMaker.start.title")}</h3>
        <p>{t("menuMaker.start.body")}</p>
        <ol>
          <li>{t("menuMaker.start.steps.template")}</li>
          <li>{t("menuMaker.start.steps.symbols")}</li>
          <li>{t("menuMaker.start.steps.generate")}</li>
        </ol>
        <div className="tm-mm-start-actions">
          <button type="button" className="tm-btn tm-btn-primary" onClick={() => studio.openDialog({ type: "projects" })}>
            <Plus size={15} strokeWidth={2} aria-hidden />
            {t("menuMaker.start.begin")}
          </button>
        </div>
      </div>
    );
  } else {
    const qualities = sourceInfo?.qualities.map((quality) => quality.toUpperCase()).join(" ") ?? "";
    body = (
      <>
        <header className="tm-mm-bar" role="toolbar" aria-label={t("menuMaker.bar.aria")}>
          <div className="tm-mm-bar-group">
            <button
              type="button"
              className={tool}
              data-bar="projects"
              onClick={() => studio.openDialog({ type: "projects" })}
            >
              <FolderOpen size={14} strokeWidth={2} aria-hidden />
              {t("menuMaker.bar.menus")}
            </button>
            <label className="tm-mm-name">
              <span className="tm-mm-visually-hidden">{t("menuMaker.bar.name")}</span>
              <input
                value={project.name}
                maxLength={MENU_MAKER_MAX_NAME}
                onChange={(event) => studio.update((current) => ({ ...current, name: event.target.value }), "name")}
                onBlur={studio.settle}
                aria-label={t("menuMaker.bar.name")}
              />
              {dirty ? (
                <i className="tm-mm-dirty" title={t("menuMaker.bar.unsaved")} aria-label={t("menuMaker.bar.unsaved")} />
              ) : null}
            </label>
            <button
              type="button"
              className={tool}
              data-bar="save"
              disabled={!dirty || studio.saving || !project.name.trim()}
              onClick={() => void saveProject()}
              title={`${t("menuMaker.bar.saveHint")} (${t("menuMaker.bar.saveShortcut")})`}
            >
              <Save size={14} strokeWidth={2} aria-hidden />
              {t("menuMaker.bar.save")}
            </button>
            <button
              type="button"
              className={`${tool} tm-mm-icon-btn`}
              disabled={history.past.length === 0}
              onClick={undo}
              aria-label={t("massFx.undo")}
              title={`${t("massFx.undo")} (${t("massFx.undoShortcut")})`}
            >
              <Undo2 size={14} strokeWidth={2} aria-hidden />
            </button>
            <button
              type="button"
              className={`${tool} tm-mm-icon-btn`}
              disabled={history.future.length === 0}
              onClick={redo}
              aria-label={t("massFx.redo")}
              title={`${t("massFx.redo")} (${t("massFx.redoShortcut")})`}
            >
              <Redo2 size={14} strokeWidth={2} aria-hidden />
            </button>
          </div>
          <div className="tm-mm-bar-group">
            <button
              type="button"
              className={tool}
              data-bar="source"
              onClick={() => studio.openDialog({ type: "source" })}
              title={t("menuMaker.bar.sourceHint")}
            >
              <Layers size={14} strokeWidth={2} aria-hidden />
              {t(`menuMaker.bar.source.${project.source.kind}`)}
              {qualities ? <span className="tm-mm-bar-sub">{qualities}</span> : null}
              {project.geode.enabled ? <span className="tm-mm-tag">{t("menuMaker.bar.geode")}</span> : null}
            </button>
            <button
              type="button"
              className={tool}
              data-bar="library"
              onClick={() => studio.openDialog({ type: "library", kind: "template" })}
            >
              <Images size={14} strokeWidth={2} aria-hidden />
              {t("menuMaker.bar.library")}
            </button>
            <button
              type="button"
              className={tool}
              data-bar="credits"
              onClick={() => studio.openDialog({ type: "credits" })}
            >
              <ScrollText size={14} strokeWidth={2} aria-hidden />
              {t("menuMaker.bar.credits")}
            </button>
            <button
              type="button"
              className="tm-btn tm-btn-primary tm-btn--sm"
              data-bar="generate"
              onClick={() => studio.openDialog({ type: "generate" })}
            >
              <Play size={14} strokeWidth={2} aria-hidden />
              {t("menuMaker.bar.generate")}
            </button>
          </div>
        </header>

        {notice ? (
          <div className={`tm-mm-banner is-${notice.tone}`} role={notice.tone === "error" ? "alert" : "status"}>
            <p>{notice.text}</p>
            <button
              type="button"
              className={`${tool} tm-mm-icon-btn`}
              onClick={() => studio.setNotice(null)}
              aria-label={t("menuMaker.common.dismiss")}
            >
              <X size={14} strokeWidth={2} aria-hidden />
            </button>
          </div>
        ) : null}

        <div className="tm-mm-body">
          <ScopeTree />
          <PreviewPane />
          <Inspector />
        </div>

        <footer className="tm-mm-status" aria-live="polite">
          <span>
            <strong>{generated}</strong> {t("menuMaker.status.generated")}
          </span>
          <span>
            <strong>{buttons.length - generated}</strong> {t("menuMaker.status.kept")}
          </span>
          {buttons.length > 0 && generated === 0 ? (
            <span className="tm-mm-status-hint">
              <BookOpenText size={13} strokeWidth={2} aria-hidden />
              {t("menuMaker.status.noTemplate")}
            </span>
          ) : null}
          <span className="tm-mm-status-end">{t("menuMaker.status.safe")}</span>
        </footer>
      </>
    );
  }

  return (
    <MenuMakerProvider value={studio}>
      <div className="tm-pc-page tm-mm" data-testid="menu-maker" data-status={status}>
        {body}
      </div>
      <Dialogs studio={studio} gameFound={geometryDashFound} />
    </MenuMakerProvider>
  );
}
