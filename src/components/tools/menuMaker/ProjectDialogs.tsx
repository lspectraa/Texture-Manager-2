import { useCallback, useEffect, useState } from "react";
import { FolderOpen, Plus, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import type {
  MenuMakerProject,
  MenuMakerProjectSummary,
  MenuMakerQuality,
  MenuMakerSource,
  MenuMakerSourceInfo,
} from "../../../domain/menuMaker";
import { MENU_MAKER_MAX_NAME } from "../../../domain/menuMakerScopes";
import { pickMenuMakerFolder } from "../../../services/menuMakerPickers";
import {
  applyMenuMakerPreset,
  deleteMenuMakerProject,
  describeMenuMakerSource,
  listMenuMakerProjects,
  newMenuMakerProject,
  saveMenuMakerProject,
} from "../../../services/tauriMenuMaker";
import { TabsB, ToolTextField } from "../layout";
import { MenuMakerDialog } from "./parts";
import { useMenuMaker } from "./studio";

type SourceChoice = "game" | "resources" | "pack";

const choiceOf = (source: MenuMakerSource): SourceChoice =>
  source.kind === "folder" ? "pack" : source.resourcesDir ? "resources" : "game";

const pathOf = (source: MenuMakerSource): string =>
  source.kind === "folder" ? source.path : (source.resourcesDir ?? "");

type SourceChooserProps = {
  source: MenuMakerSource;
  onChange: (source: MenuMakerSource) => void;
  gameFound: boolean;
};

/**
 * Where a menu's sheets come from: the game the app found, a Resources folder, or a pack. The
 * sheets the folder has are listed, so a wrong folder shows before anything is made of it.
 */
function SourceChooser({ source, onChange, gameFound }: SourceChooserProps) {
  const { t } = useTranslation("tools");
  const [info, setInfo] = useState<MenuMakerSourceInfo | null>(null);
  const [problem, setProblem] = useState(false);
  const choice = choiceOf(source);
  const key = JSON.stringify(source);

  useEffect(() => {
    let gone = false;
    setInfo(null);
    setProblem(false);
    if (choice !== "game" && !pathOf(source)) {
      return;
    }
    void describeMenuMakerSource(source).then((answer) => {
      if (gone) {
        return;
      }
      if (answer.ok) {
        setInfo(answer.value);
      } else {
        setProblem(true);
      }
    });
    return () => {
      gone = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const pick = async (kind: "resources" | "pack"): Promise<void> => {
    const folder = await pickMenuMakerFolder(t(`menuMaker.source.pick.${kind}`));
    if (folder) {
      onChange(kind === "pack" ? { kind: "folder", path: folder } : { kind: "gameInstall", resourcesDir: folder });
    }
  };

  // One row for a sheet, whatever qualities the folder has it in.
  const sheets = new Map<string, { qualities: MenuMakerQuality[]; buttons: number }>();
  for (const sheet of info?.sheets ?? []) {
    const entry = sheets.get(sheet.base) ?? { qualities: [], buttons: 0 };
    sheets.set(sheet.base, entry);
    entry.qualities.push(sheet.quality);
    entry.buttons = Math.max(entry.buttons, sheet.catalogSprites);
  }
  const found = sheets.size > 0;

  const option = (value: SourceChoice, select: () => void, disabled = false) => (
    <label className={`tm-chk tm-chk--radio${disabled ? " is-disabled" : ""}`}>
      <input type="radio" name="tm-mm-source" checked={choice === value} disabled={disabled} onChange={select} />
      <span className="tm-chk-ui" aria-hidden="true" />
      <span className="tm-chk-copy">
        <span className="tm-chk-lab">{t(`menuMaker.source.choices.${value}.label`)}</span>
        <span className="tm-fld-hint">
          {choice === value && (pathOf(source) || found)
            ? pathOf(source) || info?.dir
            : disabled
              ? t("menuMaker.source.gameMissing")
              : t(`menuMaker.source.choices.${value}.hint`)}
        </span>
      </span>
    </label>
  );

  return (
    <fieldset className="tm-mm-checks">
      <legend>{t("menuMaker.source.question")}</legend>
      {/* A game source that answers with its sheets is there, whatever the settings say. */}
      {option("game", () => onChange({ kind: "gameInstall" }), !gameFound && !(choice === "game" && found))}
      {option("resources", () => void pick("resources"))}
      {option("pack", () => void pick("pack"))}
      {choice !== "game" ? (
        <button type="button" className="tm-btn tm-btn-ghost tm-btn--sm" onClick={() => void pick(choice)}>
          <FolderOpen size={14} strokeWidth={2} aria-hidden />
          {t(pathOf(source) ? "menuMaker.source.changeFolder" : "menuMaker.source.chooseFolder")}
        </button>
      ) : null}
      <p className={`tm-mm-hint${problem || (info && !found) ? " is-warning" : ""}`} aria-live="polite">
        {problem
          ? t("menuMaker.source.unreadable")
          : info
            ? found
              ? t("menuMaker.source.found", {
                  count: sheets.size,
                  qualities: info.qualities.map((quality) => quality.toUpperCase()).join(", "),
                })
              : t("menuMaker.source.noSheets")
            : ""}
      </p>
      {found ? (
        <details className="tm-mm-details">
          <summary>{t("menuMaker.source.showSheets")}</summary>
          <table className="tm-mm-table">
            <thead>
              <tr>
                <th>{t("menuMaker.generate.sheet")}</th>
                <th>{t("menuMaker.source.qualities")}</th>
                <th>{t("menuMaker.source.buttonsInSheet")}</th>
              </tr>
            </thead>
            <tbody>
              {[...sheets.entries()].map(([base, entry]) => (
                <tr key={base}>
                  <td>{base}</td>
                  <td>{entry.qualities.map((quality) => quality.toUpperCase()).join(" · ")}</td>
                  <td>{entry.buttons}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      ) : null}
    </fieldset>
  );
}

type ProjectsTab = "open" | "new" | "presets";

/** Menus: open one, start a new one from a source, delete one; and presets to reuse settings. */
export function ProjectsDialog({ gameFound }: { gameFound: boolean }) {
  const { t, i18n } = useTranslation("tools");
  const studio = useMenuMaker();
  const { project, dirty } = studio;
  const [tab, setTab] = useState<ProjectsTab>(project ? "open" : "new");
  const [projects, setProjects] = useState<MenuMakerProjectSummary[] | null>(null);
  const [presets, setPresets] = useState<MenuMakerProjectSummary[] | null>(null);
  const [name, setName] = useState("");
  const [presetName, setPresetName] = useState("");
  const [source, setSource] = useState<MenuMakerSource>(
    gameFound ? { kind: "gameInstall" } : { kind: "folder", path: "" },
  );
  const [pending, setPending] = useState<(() => Promise<void>) | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const reload = useCallback(async (): Promise<void> => {
    const [projectList, presetList] = await Promise.all([
      listMenuMakerProjects("project"),
      listMenuMakerProjects("preset"),
    ]);
    setProjects(projectList.ok ? projectList.value : []);
    setPresets(presetList.ok ? presetList.value : []);
  }, []);
  useEffect(() => {
    void reload();
  }, [reload]);

  /** Runs `work` at once, or after the user said what happens to the unsaved changes. */
  const guarded = (work: () => Promise<void>): void => {
    if (dirty) {
      setPending(() => work);
    } else {
      void work();
    }
  };

  const open = (id: string): void =>
    guarded(async () => {
      if (await studio.openProject(id)) {
        studio.closeDialog();
      }
    });

  const create = (): void =>
    guarded(async () => {
      if (await studio.createProject(name.trim(), source)) {
        studio.closeDialog();
      }
    });

  const remove = async (id: string): Promise<void> => {
    setBusy(true);
    if (await studio.removeProject(id)) {
      setConfirmDelete(null);
      await reload();
    }
    setBusy(false);
  };

  const savePreset = async (): Promise<void> => {
    if (!project) {
      return;
    }
    setBusy(true);
    // A preset has an id of its own, so it never replaces another one of the same menu.
    const blank = studio.take(await newMenuMakerProject(presetName.trim()));
    if (blank) {
      const preset: MenuMakerProject = {
        ...blank,
        global: project.global,
        families: project.families,
        kinds: project.kinds,
        groups: project.groups,
        buttons: project.buttons,
      };
      if (studio.take(await saveMenuMakerProject("preset", preset)) !== null) {
        setPresetName("");
        await reload();
      }
    }
    setBusy(false);
  };

  const applyPreset = async (id: string): Promise<void> => {
    if (!project) {
      return;
    }
    setBusy(true);
    const applied = studio.take(await applyMenuMakerPreset(project, id));
    if (applied) {
      studio.update(() => applied);
      studio.closeDialog();
    }
    setBusy(false);
  };

  const removePreset = async (id: string): Promise<void> => {
    setBusy(true);
    if (studio.take(await deleteMenuMakerProject("preset", id)) !== null) {
      setConfirmDelete(null);
      await reload();
    }
    setBusy(false);
  };

  const date = (value: string): string => {
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime())
      ? value
      : parsed.toLocaleString(i18n.language, { dateStyle: "medium", timeStyle: "short" });
  };
  const sourceReady = source.kind === "gameInstall" ? gameFound || Boolean(source.resourcesDir) : source.path !== "";

  const list = (
    entries: MenuMakerProjectSummary[] | null,
    empty: string,
    primary: { label: string; run: (id: string) => void; disabled?: boolean },
    onDelete: (id: string) => Promise<void>,
  ) => (
    <>
      {entries === null ? <p className="tm-mm-empty">{t("menuMaker.common.loading")}</p> : null}
      {entries?.length === 0 ? <p className="tm-mm-empty">{empty}</p> : null}
      <ul className="tm-mm-style-list">
        {(entries ?? []).map((entry) => (
          <li key={entry.id} className="tm-mm-style" data-project={entry.id}>
            <div className="tm-mm-style-text">
              <strong>
                {entry.name}
                {entry.id === project?.id && primary.run === open ? (
                  <span className="tm-mm-tag">{t("menuMaker.projects.current")}</span>
                ) : null}
              </strong>
              <span className={`tm-fld-hint${entry.problem ? " is-warning" : ""}`}>
                {entry.problem ? t("menuMaker.projects.unreadable") : date(entry.updatedAt)}
              </span>
            </div>
            {confirmDelete === entry.id ? (
              <>
                <button type="button" className="tm-btn tm-btn-ghost tm-btn--sm" onClick={() => setConfirmDelete(null)}>
                  {t("menuMaker.common.cancel")}
                </button>
                <button
                  type="button"
                  className="tm-btn tm-btn-acc tm-btn--sm"
                  disabled={busy}
                  onClick={() => void onDelete(entry.id)}
                >
                  {t("menuMaker.projects.deleteConfirm")}
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  className="tm-btn tm-btn-primary tm-btn--sm"
                  disabled={busy || primary.disabled || entry.problem !== null}
                  onClick={() => primary.run(entry.id)}
                >
                  {primary.label}
                </button>
                <button
                  type="button"
                  className="tm-btn tm-btn-ghost tm-btn--sm tm-mm-icon-btn"
                  onClick={() => setConfirmDelete(entry.id)}
                  aria-label={t("menuMaker.projects.delete", { name: entry.name })}
                  title={t("menuMaker.projects.delete", { name: entry.name })}
                >
                  <Trash2 size={14} strokeWidth={2} aria-hidden />
                </button>
              </>
            )}
          </li>
        ))}
      </ul>
    </>
  );

  return (
    <MenuMakerDialog
      name="projects"
      title={t("menuMaker.projects.title")}
      subtitle={t("menuMaker.projects.subtitle")}
      onClose={studio.closeDialog}
    >
      {pending ? (
        <div className="tm-mm-banner is-warning" role="alertdialog" aria-label={t("menuMaker.projects.unsavedTitle")}>
          <p>{t("menuMaker.projects.unsaved", { name: project?.name ?? "" })}</p>
          <div className="tm-mm-banner-actions">
            <button type="button" className="tm-btn tm-btn-ghost tm-btn--sm" onClick={() => setPending(null)}>
              {t("menuMaker.common.cancel")}
            </button>
            <button
              type="button"
              className="tm-btn tm-btn-ghost tm-btn--sm"
              onClick={() => {
                const work = pending;
                setPending(null);
                void work();
              }}
            >
              {t("menuMaker.projects.discard")}
            </button>
            <button
              type="button"
              className="tm-btn tm-btn-primary tm-btn--sm"
              onClick={() => {
                const work = pending;
                setPending(null);
                void studio.saveProject().then((saved) => (saved ? work() : undefined));
              }}
            >
              {t("menuMaker.projects.saveFirst")}
            </button>
          </div>
        </div>
      ) : null}

      <TabsB
        aria-label={t("menuMaker.projects.tabsAria")}
        value={tab}
        options={(["open", "new", "presets"] as const).map((value) => ({
          value,
          label: t(`menuMaker.projects.tabs.${value}`),
        }))}
        onChange={(next) => {
          setTab(next);
          setConfirmDelete(null);
        }}
      />

      {tab === "open"
        ? list(projects, t("menuMaker.projects.empty"), { label: t("menuMaker.projects.open"), run: open }, remove)
        : null}

      {tab === "new" ? (
        <form
          className="tm-mm-form"
          onSubmit={(event) => {
            event.preventDefault();
            if (name.trim() && sourceReady) {
              create();
            }
          }}
        >
          <ToolTextField
            label={t("menuMaker.projects.name")}
            value={name}
            onChange={(next) => setName(next.slice(0, MENU_MAKER_MAX_NAME))}
            placeholder={t("menuMaker.projects.namePlaceholder")}
          />
          <SourceChooser source={source} onChange={setSource} gameFound={gameFound} />
          <button type="submit" className="tm-btn tm-btn-primary" disabled={!name.trim() || !sourceReady}>
            <Plus size={14} strokeWidth={2} aria-hidden />
            {t("menuMaker.projects.create")}
          </button>
        </form>
      ) : null}

      {tab === "presets" ? (
        <>
          <p className="tm-mm-hint">{t("menuMaker.projects.presetsHint")}</p>
          {project ? (
            <form
              className="tm-mm-styles-save"
              onSubmit={(event) => {
                event.preventDefault();
                if (presetName.trim()) {
                  void savePreset();
                }
              }}
            >
              <ToolTextField
                label={t("menuMaker.projects.presetSave")}
                value={presetName}
                onChange={(next) => setPresetName(next.slice(0, MENU_MAKER_MAX_NAME))}
                placeholder={t("menuMaker.projects.presetPlaceholder")}
              />
              <button type="submit" className="tm-btn tm-btn-acc tm-btn--sm" disabled={busy || !presetName.trim()}>
                {t("menuMaker.projects.presetSaveAction")}
              </button>
            </form>
          ) : null}
          {list(
            presets,
            t("menuMaker.projects.presetsEmpty"),
            {
              label: t("menuMaker.projects.presetApply"),
              run: (id) => void applyPreset(id),
              disabled: !project,
            },
            removePreset,
          )}
        </>
      ) : null}
    </MenuMakerDialog>
  );
}

/**
 * The source of the open menu: where its sheets come from, and whether the sheets of Geode
 * and of mods are part of it.
 */
export function SourceDialog({ gameFound }: { gameFound: boolean }) {
  const { t } = useTranslation("tools");
  const studio = useMenuMaker();
  const { project, geodeSheets, geodeFramesLeftOut } = studio;
  if (!project) {
    return null;
  }

  const mods = new Map<string, { sheets: Set<string>; frames: Set<string> }>();
  for (const sheet of geodeSheets) {
    const entry = mods.get(sheet.modId) ?? { sheets: new Set<string>(), frames: new Set<string>() };
    mods.set(sheet.modId, entry);
    entry.sheets.add(sheet.base);
    for (const frame of sheet.frames) {
      entry.frames.add(frame.button.name);
    }
  }
  const setGeode = (geode: MenuMakerProject["geode"]): void =>
    studio.update((current) => ({ ...current, geode }));
  const pickGeode = async (): Promise<void> => {
    const folder = await pickMenuMakerFolder(t("menuMaker.geode.pick"));
    if (folder) {
      setGeode({ enabled: true, dir: folder });
    }
  };

  return (
    <MenuMakerDialog
      name="source"
      title={t("menuMaker.source.title")}
      subtitle={t("menuMaker.source.subtitle")}
      onClose={studio.closeDialog}
      footer={
        <button type="button" className="tm-btn tm-btn-primary" onClick={studio.closeDialog}>
          {t("menuMaker.common.done")}
        </button>
      }
    >
      <div className="tm-mm-form">
        <SourceChooser
          source={project.source}
          gameFound={gameFound}
          onChange={(source) => studio.update((current) => ({ ...current, source }))}
        />

        <fieldset className="tm-mm-checks" data-section="geode">
          <legend>{t("menuMaker.geode.title")}</legend>
          <label className="tm-chk">
            <input
              type="checkbox"
              checked={project.geode.enabled}
              onChange={(event) => setGeode({ ...project.geode, enabled: event.target.checked })}
            />
            <span className="tm-chk-ui" aria-hidden="true" />
            <span className="tm-chk-copy">
              <span className="tm-chk-lab">{t("menuMaker.geode.include")}</span>
              <span className="tm-fld-hint">{t("menuMaker.geode.includeHint")}</span>
            </span>
          </label>
          {project.geode.enabled ? (
            <>
              <div className="tm-fld">
                <span className="tm-fld-lab">{t("menuMaker.geode.folder")}</span>
                <code className="tm-mm-path">{project.geode.dir ?? t("menuMaker.geode.folderDefault")}</code>
              </div>
              <div className="tm-mm-banner-actions">
                <button type="button" className="tm-btn tm-btn-ghost tm-btn--sm" onClick={() => void pickGeode()}>
                  <FolderOpen size={14} strokeWidth={2} aria-hidden />
                  {t("menuMaker.geode.pick")}
                </button>
                {project.geode.dir ? (
                  <button type="button" className="tm-btn tm-btn-ghost tm-btn--sm" onClick={() => setGeode({ enabled: true })}>
                    {t("menuMaker.geode.useDefault")}
                  </button>
                ) : null}
              </div>
              {mods.size === 0 ? (
                <p className="tm-mm-hint is-warning">{t("menuMaker.geode.none")}</p>
              ) : (
                <table className="tm-mm-table">
                  <thead>
                    <tr>
                      <th>{t("menuMaker.geode.mod")}</th>
                      <th>{t("menuMaker.geode.sheets")}</th>
                      <th>{t("menuMaker.geode.frames")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {[...mods.entries()].map(([mod, entry]) => (
                      <tr key={mod}>
                        <td>{mod}</td>
                        <td>{[...entry.sheets].join(", ")}</td>
                        <td>{entry.frames.size}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              {geodeFramesLeftOut > 0 ? (
                <p className="tm-mm-hint">{t("menuMaker.geode.leftOut", { count: geodeFramesLeftOut })}</p>
              ) : null}
            </>
          ) : null}
          <p className="tm-mm-hint">{t("menuMaker.geode.otherTool")}</p>
        </fieldset>
      </div>
    </MenuMakerDialog>
  );
}
