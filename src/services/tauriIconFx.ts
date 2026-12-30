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
  /** How many rows and columns at each edge of the picture have nothing on them. */
  trim: { left: number; top: number; right: number; bottom: number };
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

/** What the engine answers: `result` is `null` when it no longer holds the sprites of `token`. */
type IconFxAnswer = { token: string; result: IconFxResult | null };

/**
 * The sprites the engine was sent last, and the token it gave for them.
 *
 * ADR (tm2-022): every step of a slider sent all the sprites of the icon again, though only the
 * style had changed. The engine now keeps the sprites it was sent, decoded and cleaned, and a
 * request names them with the token. It may let go of them at any time, and then says so.
 */
let sent: { sprites: readonly IconFxSprite[]; token: string } | null = null;

const sameSprites = (a: readonly IconFxSprite[], b: readonly IconFxSprite[]): boolean =>
  a === b ||
  (a.length === b.length &&
    a.every(
      (sprite, index) => sprite.name === b[index].name && sprite.pngDataUrl === b[index].pngDataUrl,
    ));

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
    if (sent && sameSprites(sent.sprites, sprites)) {
      const { result } = await invoke<IconFxAnswer>("icon_fx_draw_cmd", {
        sheet,
        token: sent.token,
        options,
      });
      if (result) {
        return { result };
      }
    }
    const { token, result } = await invoke<IconFxAnswer>("icon_fx_draw_cmd", {
      sheet,
      sprites,
      options,
    });
    sent = { sprites, token };
    if (!result) {
      // The engine answers a request that has the sprites with their picture, or refuses it.
      throw new Error("icon fx: the engine drew nothing for the sprites it was sent");
    }
    return { result };
  } catch (err) {
    return { error: invokeErrorMessage(err, String(err)) };
  }
};
