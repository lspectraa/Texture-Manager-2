import { invoke } from "@tauri-apps/api/core";
import type { MassFxOptions } from "../domain/massFx";
import { invokeErrorMessage } from "../utils/invokeErrorMessage";
import type { IconEditorPoint, IconEditorSize } from "./tauriIconEditor";
import { isTauriRuntime } from "./tauriOperations";

/** One sprite of the icon, under the name of its frame. */
export type IconFxSprite = { name: string; pngDataUrl: string };

export type IconFxStyledSprite = IconFxSprite & {
  size: IconEditorSize;
  /** What to add to the frame's `spriteOffset` so that the icon keeps its place. */
  offsetShift: IconEditorPoint;
};

export type IconFxResult = {
  /** The sprites that got the style. Those of a type that is switched off are not among them. */
  sprites: IconFxStyledSprite[];
  pixelArt: boolean;
  block: number;
};

export type IconFxRequest = {
  /** Name of the sheet without `.plist`. The engine reads the quality from it, not the file. */
  sheet: string;
  sprites: IconFxSprite[];
  options: MassFxOptions;
};

/**
 * The sprites of one icon with the style applied, drawn by the code a Mass FX run uses. No file is
 * read or written. `null` outside the desktop/mobile app, where there is no engine to ask.
 */
export const renderIconFx = async ({
  sheet,
  sprites,
  options,
}: IconFxRequest): Promise<{ result: IconFxResult } | { error: string } | null> => {
  if (!isTauriRuntime()) {
    return null;
  }
  try {
    const result = await invoke<IconFxResult>("icon_fx_render_cmd", { sheet, sprites, options });
    return { result };
  } catch (err) {
    return { error: invokeErrorMessage(err, String(err)) };
  }
};
