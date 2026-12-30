import { invoke } from "@tauri-apps/api/core";
import type { MassFxOptions } from "../domain/massFx";
import { invokeErrorMessage } from "../utils/invokeErrorMessage";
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
  /** The quality of the sheet the icon was read from. */
  quality: "uhd" | "hd" | "low";
};

export type MassFxPreview = {
  /** The first icon of every type the pack has: cube, ship, ball and so on. */
  icons: MassFxPreviewIcon[];
};

export type MassFxPreviewRequest = {
  inputDir: string;
  options: MassFxOptions;
  /** Read the sheets from disk again. */
  refresh?: boolean;
};

/**
 * The first icon of every type in the pack with the style applied, drawn by the code a run uses.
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
      refresh: request.refresh ?? false,
    });
    return { preview };
  } catch (err) {
    return { error: invokeErrorMessage(err, String(err)) };
  }
};
