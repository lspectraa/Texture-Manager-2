/**
 * Showcase's engine (tm2-036), one function per Tauri command of
 * `src-tauri/src/showcase_commands.rs`.
 *
 * ADR-003: Showcase is an interactive tool with dedicated invokes, not a batch operation.
 * See docs/adrs/003-batch-vs-dedicated-invokes.md
 *
 * The engine keeps the art of one pack. `scanShowcasePack` opens it, the previews and exports
 * draw from it, and `closeShowcase` lets it go. Every function answers with a `ShowcaseAnswer`.
 */
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type {
  ShowcaseExported,
  ShowcaseExportRequest,
  ShowcasePreview,
  ShowcaseProgress,
  ShowcaseRequestOptions,
  ShowcaseSummary,
} from "../domain/showcase";
import { invokeErrorMessage } from "../utils/invokeErrorMessage";
import { isTauriRuntime } from "../utils/platform";

export type ShowcaseAnswer<T> = { ok: true; value: T } | { ok: false; error: string };

/** The event a scan sends while it reads the pack's files. */
export const SHOWCASE_PROGRESS_EVENT = "showcase-progress";

/** What the engine's commands say on a phone. A browser has no engine either. */
// ADR-004: Showcase's engine is built for desktop only, as Menu Maker's is. See docs/adrs/004-menu-maker-desktop-only-engine.md
export const SHOWCASE_DESKTOP_ONLY = "Showcase is only available in the desktop app.";

const ask = async <T>(command: string, args?: Record<string, unknown>): Promise<ShowcaseAnswer<T>> => {
  if (!isTauriRuntime()) {
    return { ok: false, error: SHOWCASE_DESKTOP_ONLY };
  }
  try {
    return { ok: true, value: await invoke<T>(command, args) };
  } catch (err) {
    return { ok: false, error: invokeErrorMessage(err, String(err)) };
  }
};

/** A close that is still on its way. A scan waits for it, or the close would end the scan. */
let closing: Promise<unknown> = Promise.resolve();

/**
 * Reads the pack and compares it with the game on this computer. The pack that was open is let
 * go, and a scan that is still running is given up.
 */
export const scanShowcasePack = async (
  packDir: string,
  onProgress?: (progress: ShowcaseProgress) => void,
): Promise<ShowcaseAnswer<ShowcaseSummary>> => {
  await closing;
  if (!isTauriRuntime()) {
    return ask("showcase_scan");
  }
  const unlisten = await listen<ShowcaseProgress>(SHOWCASE_PROGRESS_EVENT, (event) => {
    onProgress?.(event.payload);
  });
  try {
    return await ask<ShowcaseSummary>("showcase_scan", { packDir });
  } finally {
    unlisten();
  }
};

/** Draws the open pack at the size of a preview, and says which sizes it can be exported in. */
export const previewShowcase = (options: ShowcaseRequestOptions) =>
  ask<ShowcasePreview>("showcase_preview", { options });

/** Writes the picture to the file the user picked. The engine refuses a file inside the pack. */
export const exportShowcase = (request: ShowcaseExportRequest) =>
  ask<ShowcaseExported>("showcase_export", { request });

/** Asks a running scan to stop. */
export const cancelShowcaseScan = () => ask<null>("showcase_cancel");

/** Gives up a running scan and lets the pack's art go. */
export const closeShowcase = (): Promise<unknown> => {
  closing = ask<null>("showcase_close");
  return closing;
};
