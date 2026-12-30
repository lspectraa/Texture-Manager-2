import { invoke } from "@tauri-apps/api/core";
import type { MassFxOptions } from "../domain/massFx";
import { isTauriRuntime } from "./tauriOperations";

/** One icon of the pack, before and after the style. Both pictures have the same size. */
export type MassFxPreviewIcon = {
  sheet: string;
  frame: string;
  before: string;
  after: string;
  width: number;
  height: number;
  pixelArt: boolean;
  block: number;
};

export type MassFxPreview = {
  icons: MassFxPreviewIcon[];
  /** Sheets of the previewed quality in the pack. */
  sheetCount: number;
  /** Index of the first sheet shown. */
  offset: number;
  quality: "uhd" | "hd" | "low";
};

export type MassFxPreviewRequest = {
  inputDir: string;
  options: MassFxOptions;
  /** Index of the first sheet to show; wraps around the pack. */
  offset: number;
  limit: number;
  /** Read the sheets from disk again. */
  refresh?: boolean;
};

function invokeErrorMessage(err: unknown): string {
  if (typeof err === "string" && err.trim()) return err;
  if (err instanceof Error && err.message.trim()) return err.message;
  return String(err);
}

/**
 * Icons of the pack with the style applied, drawn by the code a run uses.
 * `null` outside the desktop/mobile app, where there is no engine to ask.
 */
export const getMassFxPreview = async (
  request: MassFxPreviewRequest,
): Promise<{ preview: MassFxPreview } | { error: string } | null> => {
  if (!isTauriRuntime()) {
    return null;
  }
  try {
    const preview = await invoke<MassFxPreview>("mass_fx_preview_cmd", {
      inputDir: request.inputDir,
      options: request.options,
      offset: request.offset,
      limit: request.limit,
      refresh: request.refresh ?? false,
    });
    return { preview };
  } catch (err) {
    return { error: invokeErrorMessage(err) };
  }
};
