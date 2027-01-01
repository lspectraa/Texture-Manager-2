/**
 * The file dialogs of Menu Maker. Desktop only, like its engine.
 *
 * ADR-004: Menu Maker's engine is built for desktop only. See docs/adrs/004-menu-maker-desktop-only-engine.md
 */
import { open } from "@tauri-apps/plugin-dialog";
import { isTauriRuntime } from "../utils/platform";
import { menuMakerDevMock } from "./menuMakerDevMock";
import { pickUserFolder, pickUserSaveFile } from "./tauriPicker";

/** The picture formats the library reads. */
export const MENU_MAKER_PICTURE_EXTENSIONS = ["png", "svg", "jpg", "jpeg", "webp"] as const;

/** Opens the file dialog for one or several pictures. Empty when the user cancels. */
export async function pickMenuMakerPictures(title: string, filterName: string): Promise<string[]> {
  if (!isTauriRuntime()) {
    return (await menuMakerDevMock())?.pickFiles("picture") ?? [];
  }
  // The dialog answers with a list, with one path, or with nothing when it is cancelled.
  const selected: unknown = await open({
    directory: false,
    multiple: true,
    title,
    filters: [{ name: filterName, extensions: [...MENU_MAKER_PICTURE_EXTENSIONS] }],
  });
  const paths = Array.isArray(selected) ? selected : [selected];
  return paths.filter((path): path is string => typeof path === "string" && path.trim() !== "");
}

/** Opens the file dialog for a style file. `null` when the user cancels. */
export async function pickMenuMakerStyleFile(title: string, filterName: string): Promise<string | null> {
  if (!isTauriRuntime()) {
    return (await menuMakerDevMock())?.pickFiles("style")[0] ?? null;
  }
  const selected = await open({
    directory: false,
    multiple: false,
    title,
    filters: [{ name: filterName, extensions: ["json"] }],
  });
  return typeof selected === "string" && selected.trim() ? selected : null;
}

export async function pickMenuMakerFolder(title: string): Promise<string | null> {
  if (!isTauriRuntime()) {
    return (await menuMakerDevMock())?.pickFolder() ?? null;
  }
  return pickUserFolder({ title, importToSandbox: false });
}

/** Asks where to save a `.json` style file. `null` when the user cancels. */
export async function pickMenuMakerStyleSavePath(
  title: string,
  defaultName: string,
  filterName: string,
): Promise<string | null> {
  if (!isTauriRuntime()) {
    return (await menuMakerDevMock())?.pickSaveFile(defaultName) ?? null;
  }
  const picked = await pickUserSaveFile({ title, defaultName, extensions: ["json"], filterName });
  return picked?.path ?? null;
}
