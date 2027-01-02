/**
 * Menu Maker's engine (tm2-026), one function per Tauri command of
 * `src-tauri/src/menu_maker_commands.rs`.
 *
 * ADR-003: Menu Maker is an interactive tool with dedicated invokes, not a batch operation.
 * See docs/adrs/003-batch-vs-dedicated-invokes.md
 *
 * Every function answers with a `MenuMakerAnswer`: the value, or the engine's message. Outside
 * the app there is no engine and the answer says so. On a phone the engine is not built in and
 * every command answers with a message that Menu Maker is desktop only.
 */
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { MassFxStyle } from "../domain/massFx";
import type {
  MenuFxSavedStyle,
  MenuFxSlot,
  MenuFxStack,
  MenuMakerAssetRecord,
  MenuMakerAssetUpdate,
  MenuMakerButtonPreview,
  MenuMakerCatalog,
  MenuMakerCreditsPreview,
  MenuMakerFonts,
  MenuMakerGenerateProgress,
  MenuMakerGenerateReport,
  MenuMakerGenerateRequest,
  MenuMakerGeodeKind,
  MenuMakerGeodeSheet,
  MenuMakerSymbolManifest,
  MenuMakerSymbolSvg,
  MenuMakerImportRequest,
  MenuMakerOriginalSprite,
  MenuMakerOriginalsRequest,
  MenuMakerPresetData,
  MenuMakerPresetSymbol,
  MenuMakerPreviewRequest,
  MenuMakerProject,
  MenuMakerProjectSummary,
  MenuMakerResolvedButton,
  MenuMakerSource,
  MenuMakerSourceInfo,
  MenuMakerStoreKind,
} from "../domain/menuMaker";
import { invokeErrorMessage } from "../utils/invokeErrorMessage";
import { menuMakerDevMock } from "./menuMakerDevMock";
import { isTauriRuntime } from "./tauriOperations";

export type MenuMakerAnswer<T> =
  | { ok: true; value: T }
  /** `unavailable`: there is no engine to ask (a browser). */
  | { ok: false; unavailable: boolean; error: string };

/** The event a run sends after each sheet. */
export const MENU_MAKER_PROGRESS_EVENT = "menu-maker-progress";

// ADR-004: Menu Maker's engine is built for desktop only. See docs/adrs/004-menu-maker-desktop-only-engine.md
// On a phone every command answers with that message, which comes back as `error`.
const ask = async <T>(
  command: string,
  args?: Record<string, unknown>,
): Promise<MenuMakerAnswer<T>> => {
  try {
    if (!isTauriRuntime()) {
      // A development build opened in a browser with `?menuMakerMock` has a stand-in engine.
      const mock = await menuMakerDevMock();
      return mock
        ? { ok: true, value: (await mock.invoke(command, args)) as T }
        : { ok: false, unavailable: true, error: "" };
    }
    return { ok: true, value: await invoke<T>(command, args) };
  } catch (err) {
    return { ok: false, unavailable: false, error: invokeErrorMessage(err, String(err)) };
  }
};

// ---- What the app has built in --------------------------------------------------------------

/** The game's menu buttons: 13 families, 52 kinds, 732 sprites. */
export const getMenuMakerCatalog = () => ask<MenuMakerCatalog>("menu_maker_catalog");

export const getMenuMakerGeodeKinds = () => ask<MenuMakerGeodeKind[]>("menu_maker_geode_kinds");

/** The five bundled symbol sets and every symbol with its license, author and source. */
export const getMenuMakerSymbolLibrary = () => ask<MenuMakerSymbolManifest>("menu_maker_symbol_library");

/** The preset: every meaning with its symbol in each set, and which button has which meaning. */
export const getMenuMakerPresetData = () => ask<MenuMakerPresetData>("menu_maker_preset_data");

/** The preset symbol of every button in `symbolSet`, or in the default set. */
export const getMenuMakerPresetSymbols = (symbolSet?: string) =>
  ask<MenuMakerPresetSymbol[]>("menu_maker_preset_symbols", { symbolSet: symbolSet ?? null });

/** Bundled symbols as SVG text, to show them. Up to 600 at once. */
export const getMenuMakerSymbolSvgs = (ids: string[]) =>
  ask<MenuMakerSymbolSvg[]>("menu_maker_symbol_svgs", { ids });

export const getMenuMakerSymbolLicense = (set: string) =>
  ask<string>("menu_maker_symbol_license", { set });

/** The fonts installed on the computer. */
export const getMenuMakerFonts = () => ask<MenuMakerFonts>("menu_maker_fonts");

// ---- Projects and presets -------------------------------------------------------------------

/** A new menu with the app's defaults. It is not saved yet. */
export const newMenuMakerProject = (name: string) =>
  ask<MenuMakerProject>("menu_maker_new_project", { name });

export const listMenuMakerProjects = (kind: MenuMakerStoreKind) =>
  ask<MenuMakerProjectSummary[]>("menu_maker_list_projects", { kind });

export const loadMenuMakerProject = (kind: MenuMakerStoreKind, id: string) =>
  ask<MenuMakerProject>("menu_maker_load_project", { kind, id });

export const saveMenuMakerProject = (kind: MenuMakerStoreKind, project: MenuMakerProject) =>
  ask<MenuMakerProjectSummary>("menu_maker_save_project", { kind, project });

export const deleteMenuMakerProject = (kind: MenuMakerStoreKind, id: string) =>
  ask<null>("menu_maker_delete_project", { kind, id });

/** `project` with every layer of a saved preset. Its id, name and source stay. */
export const applyMenuMakerPreset = (project: MenuMakerProject, presetId: string) =>
  ask<MenuMakerProject>("menu_maker_apply_preset", { project, presetId });

/**
 * `project` with the buttons in `sprites` back on their preset symbol. With `force` each is set to
 * its preset symbol whatever a group, its kind, its family or the menu says.
 */
export const resetMenuMakerSymbols = (project: MenuMakerProject, sprites: string[], force = false) =>
  ask<MenuMakerProject>("menu_maker_reset_symbols", { project, sprites, force });

// ---- What a button gets, and how it looks ---------------------------------------------------

/** Every setting of the buttons with the layer it comes from. Without `sprites`: the catalog. */
export const resolveMenuMakerButtons = (project: MenuMakerProject, sprites?: string[]) =>
  ask<MenuMakerResolvedButton[]>("menu_maker_resolve", { project, sprites: sprites ?? null });

/** The buttons as a run would draw them. Up to 96 at once. */
export const previewMenuMakerButtons = (project: MenuMakerProject, request: MenuMakerPreviewRequest) =>
  ask<MenuMakerButtonPreview[]>("menu_maker_preview", { project, request });

/**
 * The buttons as the project's source has them: the "before" of a before and after. Up to 96 at
 * once. Asking for no sprites gives back the memory of the sheets the engine read for this.
 */
export const getMenuMakerOriginalSprites = (project: MenuMakerProject, request: MenuMakerOriginalsRequest) =>
  ask<MenuMakerOriginalSprite[]>("menu_maker_original_sprites", { project, request });

// ---- The user's templates, symbols and art ----------------------------------------------------

export const listMenuMakerLibrary = () => ask<MenuMakerAssetRecord[]>("menu_maker_library_list");

/** Adds the PNG or SVG file at `path`. */
export const importMenuMakerAsset = (path: string, request: MenuMakerImportRequest) =>
  ask<MenuMakerAssetRecord>("menu_maker_library_import", { path, request });

export const updateMenuMakerAsset = (id: string, update: MenuMakerAssetUpdate) =>
  ask<MenuMakerAssetRecord>("menu_maker_library_update", { id, update });

export const removeMenuMakerAsset = (id: string) => ask<null>("menu_maker_library_remove", { id });

/** A small PNG data URL of a library picture. */
export const getMenuMakerAssetPreview = (id: string, maxSide = 256) =>
  ask<string>("menu_maker_library_preview", { id, maxSide });

// ---- Saved styles: Menu FX, Mass FX and Icon FX -----------------------------------------------
// Except for `menuFxStackOfStyle`, these work on a phone too.

export const listMenuFxStyles = () => ask<MenuFxSavedStyle[]>("menu_maker_styles_list");

/** Saves a style: a new one without `id`, or the one of that id again. */
export const saveMenuFxStyle = (name: string, style: MassFxStyle, id?: string) =>
  ask<MenuFxSavedStyle>("menu_maker_style_save", { id: id ?? null, name, style });

export const deleteMenuFxStyle = (id: string) => ask<null>("menu_maker_style_delete", { id });

/** Writes a saved style to the `.json` file at `path`. */
export const exportMenuFxStyle = (id: string, path: string) =>
  ask<null>("menu_maker_style_export", { id, path });

/** Reads a style from the JSON file at `path` and adds it to the library. */
export const importMenuFxStyle = (path: string) =>
  ask<MenuFxSavedStyle>("menu_maker_style_import", { path });

/**
 * What a layer has to hold to look like `style`: each of its effects set, and each effect in
 * `clear` (what the weaker layers give) that the style does not have set to none.
 */
export const menuFxStackOfStyle = (style: MassFxStyle, clear: MenuFxSlot[] = []) =>
  ask<MenuFxStack>("menu_maker_style_to_stack", { style, clear });

// ---- The source and Geode -------------------------------------------------------------------

/** The menu sheets a source has, and at which qualities. */
export const describeMenuMakerSource = (source: MenuMakerSource) =>
  ask<MenuMakerSourceInfo>("menu_maker_describe_source", { source });

/** The sheets of Geode and of mods, every frame as a button: in `dir`, or in the game install. */
export const discoverMenuMakerGeode = (dir?: string) =>
  ask<MenuMakerGeodeSheet[]>("menu_maker_discover_geode", { dir: dir ?? null });

// ---- Generating -----------------------------------------------------------------------------

/** What `CREDITS.txt` would say and what a run would report now. Nothing is written. */
export const previewMenuMakerCredits = (project: MenuMakerProject) =>
  ask<MenuMakerCreditsPreview>("menu_maker_credits_preview", { project });

/**
 * Generates the pack into a new folder. Nothing is ever written into the source, the game or a
 * folder that has other files in it. One run at a time.
 */
export const generateMenuMakerPack = async (
  request: MenuMakerGenerateRequest,
  onProgress?: (progress: MenuMakerGenerateProgress) => void,
): Promise<MenuMakerAnswer<MenuMakerGenerateReport>> => {
  if (!isTauriRuntime()) {
    const mock = await menuMakerDevMock();
    if (!mock) {
      return { ok: false, unavailable: true, error: "" };
    }
    try {
      const report = await mock.generate({ request }, (progress) => onProgress?.(progress));
      return { ok: true, value: report as MenuMakerGenerateReport };
    } catch (err) {
      return { ok: false, unavailable: false, error: invokeErrorMessage(err, String(err)) };
    }
  }
  const unlisten = await listen<MenuMakerGenerateProgress>(MENU_MAKER_PROGRESS_EVENT, (event) => {
    onProgress?.(event.payload);
  });
  try {
    return await ask<MenuMakerGenerateReport>("menu_maker_generate", { request });
  } finally {
    unlisten();
  }
};

/** Asks the run that is generating to stop. It leaves the output folder as it was before the run. */
export const cancelMenuMakerRun = () => ask<null>("menu_maker_cancel");
