import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import type {
  MenuFxTarget,
  MenuMakerAssetKind,
  MenuMakerAssetRecord,
  MenuMakerButtonState,
  MenuMakerCatalog,
  MenuMakerGeodeKind,
  MenuMakerGeodeSheet,
  MenuMakerProject,
  MenuMakerQuality,
  MenuMakerResolvedButton,
  MenuMakerSource,
  MenuMakerSourceInfo,
  MenuMakerSymbolManifest,
} from "../../../domain/menuMaker";
import { MENU_MAKER_QUALITIES } from "../../../domain/menuMaker";
import {
  EMPTY_MENU_MAKER_HISTORY,
  MENU_MAKER_GLOBAL_SCOPE,
  menuMakerFirstValue,
  menuMakerHasUnsavedChanges,
  menuMakerHistoryReducer,
  menuMakerScopeKey,
  menuMakerScopeMembers,
  menuMakerStatePath,
  setMenuMakerSetting,
  setMenuMakerSettingEach,
  type MenuMakerHistory,
  type MenuMakerProvenance,
  type MenuMakerScope,
  type MenuMakerSettingPath,
} from "../../../domain/menuMakerScopes";
import {
  deleteMenuMakerProject,
  describeMenuMakerSource,
  discoverMenuMakerGeode,
  getMenuMakerCatalog,
  getMenuMakerGeodeKinds,
  getMenuMakerOriginalSprites,
  getMenuMakerSymbolLibrary,
  listMenuMakerLibrary,
  loadMenuMakerProject,
  newMenuMakerProject,
  resolveMenuMakerButtons,
  saveMenuMakerProject,
  type MenuMakerAnswer,
} from "../../../services/tauriMenuMaker";
import { menuMakerErrorText } from "./messages";

/** The id of the menu that was open last, to open it again. */
export const MENU_MAKER_LAST_PROJECT_KEY = "texture-manager:menu-maker:last-project:v1";
/** How long the screen waits after a change before it asks the engine again. */
export const MENU_MAKER_ENGINE_DELAY_MS = 140;
/** Geode's own blank bases are always listed; the other sprites of mods only up to this many. */
export const MENU_MAKER_MAX_GEODE_FRAMES = 1500;
/** The kind the engine gives a mod's sprite that is not one of Geode's blank bases. */
export const MENU_MAKER_GEODE_OTHER_KIND = "geode.other";
export const MENU_MAKER_GEODE_FAMILY = "geode";

export type MenuMakerBuiltIn = {
  catalog: MenuMakerCatalog;
  geodeKinds: MenuMakerGeodeKind[];
  symbols: MenuMakerSymbolManifest;
};

/** What "Choose…" in the inspector asks a picker for: the setting the choice goes into. */
export type MenuMakerPick = {
  path: MenuMakerSettingPath;
  /** The shape a template is chosen for, to list the fitting ones first. */
  shape?: string;
};

export type MenuMakerDialogState =
  | { type: "projects" }
  | { type: "source" }
  | { type: "library"; kind: MenuMakerAssetKind; pick?: MenuMakerPick }
  | { type: "symbols" }
  | { type: "fonts" }
  | { type: "styles" }
  | { type: "generate" }
  | { type: "credits" }
  /** A group of the user's: a new one (`id: null`) or one to change. */
  | { type: "group"; id: string | null };

export type MenuMakerNotice = { tone: "error" | "info"; text: string };

export type MenuMakerGeodeFrame = {
  modId: string;
  /** The canvas of the frame in the sheet of each quality the mod ships. */
  sizes: Partial<Record<MenuMakerQuality, [number, number]>>;
};

export type MenuMakerStudio = {
  status: "loading" | "ready" | "unavailable" | "error";
  statusText: string;
  builtIn: MenuMakerBuiltIn | null;

  history: MenuMakerHistory;
  project: MenuMakerProject | null;
  dirty: boolean;
  /** Changes the menu. With `key`, more changes with the same key are one undo step. */
  update: (change: (project: MenuMakerProject) => MenuMakerProject, key?: string) => void;
  /** Sets, clears (`MENU_MAKER_NONE`) or resets (`undefined`) one setting of the scope on screen. */
  edit: (path: MenuMakerSettingPath, value: unknown, coalesce?: boolean) => void;
  /**
   * Changes a setting that holds several values (an offset, an outline): `change` gets what is
   * there and gives the whole setting back. Buttons that differ each keep what it leaves alone.
   */
  editEach: <T>(
    path: MenuMakerSettingPath,
    provenance: MenuMakerProvenance<T>,
    change: (now: T | null) => T,
    coalesce?: boolean,
  ) => void;
  /** Ends the undo step that is open: the drag is over. */
  settle: () => void;
  undo: () => void;
  redo: () => void;

  openProject: (id: string) => Promise<boolean>;
  createProject: (name: string, source: MenuMakerSource) => Promise<boolean>;
  saveProject: () => Promise<boolean>;
  removeProject: (id: string) => Promise<boolean>;
  closeProject: () => void;
  saving: boolean;

  /** Every button the menu has: the catalog's, and the frames of Geode's sheets when they are on. */
  buttons: readonly MenuMakerResolvedButton[];
  buttonsByName: ReadonlyMap<string, MenuMakerResolvedButton>;
  /** The engine is being asked about the menu as it is now. */
  resolving: boolean;
  sourceInfo: MenuMakerSourceInfo | null;
  geodeSheets: readonly MenuMakerGeodeSheet[];
  geodeFrames: ReadonlyMap<string, MenuMakerGeodeFrame>;
  /** Sprites of mods that are not listed, because there are too many. */
  geodeFramesLeftOut: number;
  /** The canvas of each Geode frame in `names` at `quality`, for a preview. */
  canvasesOf: (names: readonly string[], quality: MenuMakerQuality) => Record<string, [number, number]>;

  library: readonly MenuMakerAssetRecord[];
  /** Reads the library again. What the buttons look like is asked about again too. */
  reloadLibrary: () => Promise<void>;
  /** Goes up when the library changed: the pictures on screen are older than it. */
  libraryEpoch: number;

  /** The part of the menu the grid lists: the row chosen in the tree. */
  browseScope: MenuMakerScope;
  setBrowseScope: (scope: MenuMakerScope) => void;
  /** The buttons picked in the grid. With any, the inspector edits them and not the tree's row. */
  selection: readonly string[];
  setSelection: (names: readonly string[]) => void;
  /** Picks a button that may not be on screen: the grid goes to its kind and to its page. */
  revealButton: (button: MenuMakerResolvedButton) => void;
  /** The button picked that way last. Another object each time, also for the same button. */
  revealed: { name: string } | null;
  /** What the inspector edits. */
  scope: MenuMakerScope;
  /** The buttons the scope reaches. */
  members: readonly MenuMakerResolvedButton[];
  /** Set to edit the settings for the buttons in one state. */
  editState: MenuMakerButtonState | null;
  setEditState: (state: MenuMakerButtonState | null) => void;
  fxTarget: MenuFxTarget;
  setFxTarget: (target: MenuFxTarget) => void;
  quality: MenuMakerQuality;
  setQuality: (quality: MenuMakerQuality) => void;

  dialog: MenuMakerDialogState | null;
  openDialog: (dialog: MenuMakerDialogState) => void;
  closeDialog: () => void;

  notice: MenuMakerNotice | null;
  setNotice: (notice: MenuMakerNotice | null) => void;
  /** Shows why the engine refused, and gives the value when it did not. */
  take: <T>(answer: MenuMakerAnswer<T>) => T | null;
  /**
   * Whether a command went through, showing why when it did not. For the commands that answer
   * nothing (delete, remove, export): their answer's value is `null` on success too.
   */
  done: (answer: MenuMakerAnswer<unknown>) => boolean;
};

const MenuMakerContext = createContext<MenuMakerStudio | null>(null);

export const MenuMakerProvider = MenuMakerContext.Provider;

export function useMenuMaker(): MenuMakerStudio {
  const studio = useContext(MenuMakerContext);
  if (!studio) {
    throw new Error("Menu Maker's parts are shown inside its panel");
  }
  return studio;
}

const readLastProject = (): string | null => {
  try {
    return window.localStorage.getItem(MENU_MAKER_LAST_PROJECT_KEY);
  } catch {
    return null;
  }
};

const storeLastProject = (id: string | null): void => {
  try {
    if (id) {
      window.localStorage.setItem(MENU_MAKER_LAST_PROJECT_KEY, id);
    } else {
      window.localStorage.removeItem(MENU_MAKER_LAST_PROJECT_KEY);
    }
  } catch {
    // Without storage the menu is chosen again next time.
  }
};

/** The quality previews start with: the best one the source has. */
function bestQuality(info: MenuMakerSourceInfo | null): MenuMakerQuality | null {
  const available = MENU_MAKER_QUALITIES.filter((quality) => info?.qualities.includes(quality));
  return available[available.length - 1] ?? null;
}

const QUALITY_SCALE: Record<MenuMakerQuality, number> = { sd: 1, hd: 2, uhd: 4 };

/** Everything Menu Maker's screen knows and can do. One per panel. */
export function useMenuMakerStudio(): MenuMakerStudio {
  const { t } = useTranslation(["tools", "errors"]);
  const [status, setStatus] = useState<MenuMakerStudio["status"]>("loading");
  const [statusText, setStatusText] = useState("");
  const [builtIn, setBuiltIn] = useState<MenuMakerBuiltIn | null>(null);
  const [history, dispatch] = useReducer(menuMakerHistoryReducer, EMPTY_MENU_MAKER_HISTORY);
  const project = history.present;
  const projectRef = useRef<MenuMakerProject | null>(project);
  projectRef.current = project;

  const [resolved, setResolved] = useState<{
    project: MenuMakerProject | null;
    buttons: MenuMakerResolvedButton[];
  }>({ project: null, buttons: [] });
  const [sourceInfo, setSourceInfo] = useState<MenuMakerSourceInfo | null>(null);
  const [geodeSheets, setGeodeSheets] = useState<MenuMakerGeodeSheet[]>([]);
  const [library, setLibrary] = useState<MenuMakerAssetRecord[]>([]);
  const [browseScope, setBrowseScopeState] = useState<MenuMakerScope>(MENU_MAKER_GLOBAL_SCOPE);
  const [selection, setSelectionState] = useState<readonly string[]>([]);
  const [revealed, setRevealed] = useState<MenuMakerStudio["revealed"]>(null);
  const [editState, setEditState] = useState<MenuMakerButtonState | null>(null);
  const [fxTarget, setFxTarget] = useState<MenuFxTarget>("template");
  const [quality, setQuality] = useState<MenuMakerQuality>("uhd");
  const [dialog, setDialog] = useState<MenuMakerDialogState | null>(null);
  const [notice, setNotice] = useState<MenuMakerNotice | null>(null);
  const [saving, setSaving] = useState(false);

  const done = useCallback(
    (answer: MenuMakerAnswer<unknown>): boolean => {
      if (answer.ok) {
        return true;
      }
      setNotice({
        tone: "error",
        text: answer.unavailable ? t("tools:menuMaker.unavailable.title") : menuMakerErrorText(t, answer.error),
      });
      return false;
    },
    [t],
  );
  const take = useCallback(
    <T,>(answer: MenuMakerAnswer<T>): T | null => (done(answer) && answer.ok ? answer.value : null),
    [done],
  );

  const [libraryEpoch, setLibraryEpoch] = useState(0);
  const reloadLibrary = useCallback(async (): Promise<void> => {
    const answer = await listMenuMakerLibrary();
    if (answer.ok) {
      setLibrary(answer.value);
      setLibraryEpoch((epoch) => epoch + 1);
    }
  }, []);

  // What the app has built in, once; then the menu that was open last.
  useEffect(() => {
    let gone = false;
    void (async () => {
      const [catalog, geodeKinds, symbols] = await Promise.all([
        getMenuMakerCatalog(),
        getMenuMakerGeodeKinds(),
        getMenuMakerSymbolLibrary(),
      ]);
      if (gone) {
        return;
      }
      if (!catalog.ok || !geodeKinds.ok || !symbols.ok) {
        const failed = [catalog, geodeKinds, symbols].find((answer) => !answer.ok);
        const unavailable = failed && !failed.ok && failed.unavailable;
        setStatus(unavailable ? "unavailable" : "error");
        setStatusText(failed && !failed.ok && !failed.unavailable ? menuMakerErrorText(t, failed.error) : "");
        return;
      }
      setBuiltIn({ catalog: catalog.value, geodeKinds: geodeKinds.value, symbols: symbols.value });
      void reloadLibrary();
      const last = readLastProject();
      if (last) {
        const answer = await loadMenuMakerProject("project", last);
        if (gone) {
          return;
        }
        if (answer.ok) {
          dispatch({ type: "open", project: answer.value, saved: true });
        } else {
          storeLastProject(null);
        }
      }
      setStatus("ready");
    })();
    return () => {
      gone = true;
    };
    // Read once: a change of language must not open the last menu again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The sheets the source has, whenever the source changes.
  const sourceKey = project ? JSON.stringify(project.source) : "";
  useEffect(() => {
    if (!sourceKey) {
      setSourceInfo(null);
      return;
    }
    let gone = false;
    void describeMenuMakerSource(JSON.parse(sourceKey) as MenuMakerSource).then((answer) => {
      if (gone) {
        return;
      }
      const info = answer.ok ? answer.value : null;
      setSourceInfo(info);
      const best = bestQuality(info);
      if (best) {
        setQuality((current) => (info?.qualities.includes(current) ? current : best));
      }
    });
    return () => {
      gone = true;
    };
  }, [sourceKey]);

  // Geode's sheets, while the menu includes them.
  const geodeKey = project?.geode.enabled ? `on:${project.geode.dir ?? ""}` : "";
  useEffect(() => {
    if (!geodeKey) {
      setGeodeSheets([]);
      return;
    }
    let gone = false;
    const dir = geodeKey.slice(3);
    void discoverMenuMakerGeode(dir || undefined).then((answer) => {
      if (gone) {
        return;
      }
      if (answer.ok) {
        setGeodeSheets(answer.value);
      } else {
        setGeodeSheets([]);
        if (!answer.unavailable) {
          setNotice({ tone: "error", text: menuMakerErrorText(t, answer.error) });
        }
      }
    });
    return () => {
      gone = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [geodeKey]);

  const { geodeFrames, geodeNames, geodeFramesLeftOut } = useMemo(() => {
    const frames = new Map<string, MenuMakerGeodeFrame>();
    const bases: string[] = [];
    const others: string[] = [];
    for (const sheet of geodeSheets) {
      for (const frame of sheet.frames) {
        const name = frame.button.name;
        const known = frames.get(name);
        if (known) {
          known.sizes[sheet.quality] = frame.size;
          continue;
        }
        frames.set(name, { modId: sheet.modId, sizes: { [sheet.quality]: frame.size } });
        (frame.button.kind === MENU_MAKER_GEODE_OTHER_KIND ? others : bases).push(name);
      }
    }
    const room = Math.max(0, MENU_MAKER_MAX_GEODE_FRAMES - bases.length);
    return {
      geodeFrames: frames,
      geodeNames: [...bases, ...others.slice(0, room)],
      geodeFramesLeftOut: Math.max(0, others.length - room),
    };
  }, [geodeSheets]);

  // What every button gets, from the engine, a moment after each change.
  const firstResolve = resolved.project === null;
  useEffect(() => {
    if (!project) {
      setResolved({ project: null, buttons: [] });
      return;
    }
    let gone = false;
    const timer = window.setTimeout(
      () => {
        void Promise.all([
          resolveMenuMakerButtons(project),
          geodeNames.length > 0 ? resolveMenuMakerButtons(project, geodeNames) : null,
        ]).then(([catalog, geode]) => {
          if (gone) {
            return;
          }
          if (!catalog.ok) {
            if (!catalog.unavailable) {
              setNotice({ tone: "error", text: menuMakerErrorText(t, catalog.error) });
            }
            return;
          }
          setResolved({
            project,
            buttons: [...catalog.value, ...(geode?.ok ? geode.value : [])],
          });
        });
      },
      firstResolve ? 0 : MENU_MAKER_ENGINE_DELAY_MS,
    );
    return () => {
      gone = true;
      window.clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project, geodeNames, libraryEpoch]);

  const buttons = resolved.buttons;
  const buttonsByName = useMemo(
    () => new Map(buttons.map((entry) => [entry.button.name, entry])),
    [buttons],
  );

  const update = useCallback<MenuMakerStudio["update"]>((change, key) => {
    const current = projectRef.current;
    if (!current) {
      return;
    }
    const next = change(current);
    if (next === current) {
      return;
    }
    projectRef.current = next;
    dispatch({ type: "set", project: next, key });
  }, []);

  const scope: MenuMakerScope = useMemo(
    () => (selection.length > 0 ? { type: "buttons", names: [...selection] } : browseScope),
    [selection, browseScope],
  );
  const scopeRef = useRef(scope);
  scopeRef.current = scope;
  const editStateRef = useRef(editState);
  editStateRef.current = editState;

  const edit = useCallback<MenuMakerStudio["edit"]>(
    (path, value, coalesce = false) => {
      const at = scopeRef.current;
      const full = menuMakerStatePath(path, editStateRef.current);
      update(
        (current) => setMenuMakerSetting(current, at, full, value),
        coalesce ? `${menuMakerScopeKey(at)}:${full.join(".")}` : undefined,
      );
    },
    [update],
  );

  const editEach = useCallback<MenuMakerStudio["editEach"]>(
    (path, provenance, change, coalesce = false) => {
      const at = scopeRef.current;
      if (at.type !== "buttons" || !provenance.mixed) {
        // One layer holds one value: the first button's stands in for what it leaves alone.
        edit(path, change(provenance.value ?? menuMakerFirstValue(provenance)?.value ?? null), coalesce);
        return;
      }
      const full = menuMakerStatePath(path, editStateRef.current);
      const values = provenance.each.map(({ name, value }) => ({ name, value: change(value) }));
      update(
        (current) => setMenuMakerSettingEach(current, full, values),
        coalesce ? `${menuMakerScopeKey(at)}:${full.join(".")}` : undefined,
      );
    },
    [edit, update],
  );

  const settle = useCallback(() => dispatch({ type: "settle" }), []);
  const undo = useCallback(() => dispatch({ type: "undo" }), []);
  const redo = useCallback(() => dispatch({ type: "redo" }), []);

  const members = useMemo(
    () => (project ? menuMakerScopeMembers(scope, project, buttons) : []),
    [scope, project, buttons],
  );

  const resetView = useCallback(() => {
    setBrowseScopeState(MENU_MAKER_GLOBAL_SCOPE);
    setSelectionState([]);
    setEditState(null);
  }, []);

  const openProject = useCallback<MenuMakerStudio["openProject"]>(
    async (id) => {
      const opened = take(await loadMenuMakerProject("project", id));
      if (!opened) {
        return false;
      }
      dispatch({ type: "open", project: opened, saved: true });
      storeLastProject(opened.id);
      resetView();
      return true;
    },
    [take, resetView],
  );

  const createProject = useCallback<MenuMakerStudio["createProject"]>(
    async (name, source) => {
      const created = take(await newMenuMakerProject(name));
      if (!created) {
        return false;
      }
      dispatch({ type: "open", project: { ...created, source }, saved: false });
      resetView();
      return true;
    },
    [take, resetView],
  );

  const saveProject = useCallback<MenuMakerStudio["saveProject"]>(async () => {
    const current = projectRef.current;
    if (!current) {
      return false;
    }
    setSaving(true);
    const saved = take(await saveMenuMakerProject("project", current));
    setSaving(false);
    if (!saved) {
      return false;
    }
    // Changes made while the file was written stay unsaved.
    if (projectRef.current === current) {
      dispatch({ type: "saved", project: current });
    }
    storeLastProject(current.id);
    return true;
  }, [take]);

  const closeProject = useCallback(() => {
    dispatch({ type: "open", project: null, saved: false });
    storeLastProject(null);
    resetView();
  }, [resetView]);

  const removeProject = useCallback<MenuMakerStudio["removeProject"]>(
    async (id) => {
      if (!done(await deleteMenuMakerProject("project", id))) {
        return false;
      }
      if (projectRef.current?.id === id) {
        closeProject();
      }
      return true;
    },
    [done, closeProject],
  );

  const setBrowseScope = useCallback((next: MenuMakerScope) => {
    setBrowseScopeState(next);
    setSelectionState([]);
    setEditState(null);
  }, []);

  const setSelection = useCallback((names: readonly string[]) => {
    setSelectionState(names);
    setEditState(null);
  }, []);

  const revealButton = useCallback<MenuMakerStudio["revealButton"]>(({ button }) => {
    setBrowseScopeState({ type: "kind", id: button.kind });
    setSelectionState([button.name]);
    setEditState(null);
    setRevealed({ name: button.name });
  }, []);

  const canvasesOf = useCallback<MenuMakerStudio["canvasesOf"]>(
    (names, wanted) => {
      const canvases: Record<string, [number, number]> = {};
      for (const name of names) {
        const frame = geodeFrames.get(name);
        if (!frame) {
          continue;
        }
        const exact = frame.sizes[wanted];
        if (exact) {
          canvases[name] = exact;
          continue;
        }
        // A mod that does not ship this quality: the size it would have at it.
        const other = MENU_MAKER_QUALITIES.find((entry) => frame.sizes[entry]);
        const size = other ? frame.sizes[other] : undefined;
        if (other && size) {
          const scale = QUALITY_SCALE[wanted] / QUALITY_SCALE[other];
          canvases[name] = [
            Math.max(1, Math.round(size[0] * scale)),
            Math.max(1, Math.round(size[1] * scale)),
          ];
        }
      }
      return canvases;
    },
    [geodeFrames],
  );

  // Leaving the screen gives back the memory of the sheets the engine read for "before".
  useEffect(
    () => () => {
      const current = projectRef.current;
      if (current) {
        void getMenuMakerOriginalSprites(current, { sprites: [], quality: "sd" });
      }
    },
    [],
  );

  return {
    status,
    statusText,
    builtIn,
    history,
    project,
    dirty: menuMakerHasUnsavedChanges(history),
    update,
    edit,
    editEach,
    settle,
    undo,
    redo,
    openProject,
    createProject,
    saveProject,
    removeProject,
    closeProject,
    saving,
    buttons,
    buttonsByName,
    resolving: project !== null && resolved.project !== project,
    sourceInfo,
    geodeSheets,
    geodeFrames,
    geodeFramesLeftOut,
    canvasesOf,
    library,
    reloadLibrary,
    libraryEpoch,
    browseScope,
    setBrowseScope,
    selection,
    setSelection,
    revealButton,
    revealed,
    scope,
    members,
    editState,
    setEditState,
    fxTarget,
    setFxTarget,
    quality,
    setQuality,
    dialog,
    openDialog: setDialog,
    closeDialog: useCallback(() => setDialog(null), []),
    notice,
    setNotice,
    take,
    done,
  };
}
