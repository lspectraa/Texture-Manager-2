/**
 * Font Maker's engine (tm2-028), one function per Tauri command of
 * `src-tauri/src/font_maker_commands.rs`.
 *
 * ADR-003: Font Maker is an interactive tool with dedicated invokes, not a batch operation.
 * See docs/adrs/003-batch-vs-dedicated-invokes.md
 *
 * Every function answers with a `FontMakerAnswer`: the value, or the engine's message. Outside
 * the app there is no engine and the answer says so. On a phone the engine is not built in and
 * every command answers with a message that Font Maker is desktop only.
 */
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { open } from "@tauri-apps/plugin-dialog";
import type {
  FontMakerConfig,
  FontMakerEntry,
  FontMakerGenerateProgress,
  FontMakerGenerateReport,
  FontMakerGenerateRequest,
  FontMakerInfo,
  FontMakerKnownConfigs,
  FontMakerPreviewReport,
  FontMakerPreviewRequest,
  FontMakerStoredConfig,
} from "../domain/fontMaker";
import { invokeErrorMessage } from "../utils/invokeErrorMessage";
import { isTauriRuntime } from "../utils/platform";
import { fontMakerDevMock } from "./fontMakerDevMock";
import { pickUserFolder } from "./tauriPicker";

export type FontMakerAnswer<T> =
  | { ok: true; value: T }
  /** `unavailable`: there is no engine to ask (a browser). */
  | { ok: false; unavailable: boolean; error: string };

/** The event a run sends after each font file. */
export const FONT_MAKER_PROGRESS_EVENT = "font-maker-progress";

// ADR-004: Font Maker's engine is built for desktop only, as Menu Maker's is. See docs/adrs/004-menu-maker-desktop-only-engine.md
// On a phone every command answers with that message, which comes back as `error`.
const ask = async <T>(command: string, args?: Record<string, unknown>): Promise<FontMakerAnswer<T>> => {
  try {
    if (!isTauriRuntime()) {
      // A development build opened in a browser with `?fontMakerMock` has a stand-in engine.
      const mock = await fontMakerDevMock();
      return mock
        ? { ok: true, value: (await mock.invoke(command, args)) as T }
        : { ok: false, unavailable: true, error: "" };
    }
    return { ok: true, value: await invoke<T>(command, args) };
  } catch (err) {
    return { ok: false, unavailable: false, error: invokeErrorMessage(err, String(err)) };
  }
};

/** The fonts of the computer, the game's font slots, the starter presets and the fields' ranges. */
export const getFontMakerInfo = () => ask<FontMakerInfo>("font_maker_info");

/** A new session: `bigFont`, `goldFont` and `chatFont` with their presets. It is not saved. */
export const newFontMakerSession = () => ask<FontMakerConfig>("font_maker_new_session");

/** A slot as it joins a session: its preset, in the font a new session would give it. */
export const getFontMakerSlotEntry = (slot: string) => ask<FontMakerEntry>("font_maker_slot_entry", { slot });

/**
 * The sample text or the page of one font at one quality, as a run would draw it. `place` names
 * where the picture is shown: a newer call for the same place stops the one before it.
 */
export const previewFontMakerFont = (request: FontMakerPreviewRequest, place: string) =>
  ask<FontMakerPreviewReport>("font_maker_preview", { request, place });

/** The configs used last, and the folder a new one is offered to be saved in. */
export const listFontMakerConfigs = () => ask<FontMakerKnownConfigs>("font_maker_recent_configs");

/** Takes a config out of the list of those used last. Its file stays. */
export const forgetFontMakerConfig = (path: string) =>
  ask<FontMakerKnownConfigs>("font_maker_forget_recent", { path });

export const openFontMakerConfig = (path: string) =>
  ask<FontMakerStoredConfig>("font_maker_open_config", { path });

/** Writes the session to `path`. A file that is already there is only replaced with `replace`. */
export const saveFontMakerConfig = (path: string, config: FontMakerConfig, replace: boolean) =>
  ask<FontMakerStoredConfig>("font_maker_save_config", { path, config, replace });

/**
 * Writes every font of the session at SD, HD and UHD. Nothing is ever written into the game or
 * into a folder that has other files in it. One run at a time.
 */
export const generateFontMakerFonts = async (
  request: FontMakerGenerateRequest,
  onProgress?: (progress: FontMakerGenerateProgress) => void,
): Promise<FontMakerAnswer<FontMakerGenerateReport>> => {
  if (!isTauriRuntime()) {
    const mock = await fontMakerDevMock();
    if (!mock) {
      return { ok: false, unavailable: true, error: "" };
    }
    try {
      const report = await mock.generate({ request }, (progress) => onProgress?.(progress));
      return { ok: true, value: report as FontMakerGenerateReport };
    } catch (err) {
      return { ok: false, unavailable: false, error: invokeErrorMessage(err, String(err)) };
    }
  }
  const unlisten = await listen<FontMakerGenerateProgress>(FONT_MAKER_PROGRESS_EVENT, (event) => {
    onProgress?.(event.payload);
  });
  try {
    return await ask<FontMakerGenerateReport>("font_maker_generate", { request });
  } finally {
    unlisten();
  }
};

/** Asks the run that is generating to stop. It leaves the output folder as it was before the run. */
export const cancelFontMakerRun = () => ask<null>("font_maker_cancel");

// ---- File dialogs. Desktop only, like the engine. ---------------------------------------------

/** Opens the file dialog for a config file. `null` when the user cancels. */
export async function pickFontMakerConfigFile(
  title: string,
  filterName: string,
  extension: string,
): Promise<string | null> {
  if (!isTauriRuntime()) {
    return (await fontMakerDevMock())?.pickConfigFile() ?? null;
  }
  const selected = await open({
    directory: false,
    multiple: false,
    title,
    filters: [{ name: filterName, extensions: [extension] }],
  });
  return typeof selected === "string" && selected.trim() ? selected : null;
}

export async function pickFontMakerFolder(title: string): Promise<string | null> {
  if (!isTauriRuntime()) {
    return (await fontMakerDevMock())?.pickFolder() ?? null;
  }
  return pickUserFolder({ title, importToSandbox: false });
}
