import type { MassFxOptions } from "../domain/massFx";
import type {
  IconEditorFrameInfo,
  IconEditorPoint,
  IconEditorSize,
} from "../services/tauriIconEditor";
import { renderIconFx, type IconFxSprite } from "../services/tauriIconFx";
import {
  buildCanvasFromSpritePng,
  canvasToPngDataUrl,
  cropCanvasByTrimInsets,
  mergeAdjustedSpriteOffset,
  type PendingFrameTextureEdit,
  type TrimInsets,
} from "./iconEditorCanvas";

/** The icon the effects are drawn on: the sprites the editor holds for it, edits included. */
export type IconFxIcon = {
  /** `null` until a new sheet is saved for the first time. */
  plistPath: string | null;
  /** Name of the sheet without `.plist`, which says the quality of its sprites. */
  sheet: string;
  sprites: IconFxSprite[];
};

/** One sprite with the effects on it. */
export type IconFxFrame = {
  sourceCanvas: HTMLCanvasElement;
  /** `sourceCanvas` without its empty edges, as the stage shows it. */
  displayCanvas: HTMLCanvasElement;
  trim: TrimInsets;
  size: IconEditorSize;
  offsetShift: IconEditorPoint;
};

export type IconFxDrawing = {
  /** What the effects were drawn on. */
  icon: IconFxIcon;
  /** The style that was drawn: the very object, which a change of the style replaces. */
  options: MassFxOptions;
  frames: Record<string, IconFxFrame>;
  pixelArt: boolean;
  block: number;
};

/** The same for as long as the icon looks the same, wherever its sprites are placed. */
export const iconFxIconKey = ({ plistPath, sheet, sprites }: IconFxIcon): string =>
  JSON.stringify([plistPath, sheet, sprites.map(({ name, pngDataUrl }) => [name, pngDataUrl])]);

/** Whether the sprites a drawing was made from are still the ones the editor holds. */
export const isIconFxDrawingOf = (
  { icon }: IconFxDrawing,
  plistPath: string | null,
  spriteCanvas: (frameName: string) => HTMLCanvasElement | undefined,
): boolean =>
  icon.plistPath === plistPath &&
  icon.sprites.every(({ name, pngDataUrl }) => {
    const canvas = spriteCanvas(name);
    return canvas !== undefined && canvasToPngDataUrl(canvas) === pngDataUrl;
  });

/** Draws the style on the icon. `null` when there is no engine to ask. */
export const drawIconFx = async (
  icon: IconFxIcon,
  options: MassFxOptions,
): Promise<{ drawing: IconFxDrawing } | { error: string } | null> => {
  const answer = await renderIconFx({ sheet: icon.sheet, sprites: icon.sprites, options });
  if (answer === null || "error" in answer) {
    return answer;
  }
  const { sprites, pixelArt, block } = answer.result;
  const frames = await Promise.all(
    sprites.map(async ({ name, pngDataUrl, size, offsetShift, trim }) => {
      const sourceCanvas = await buildCanvasFromSpritePng(pngDataUrl);
      // The engine says where the picture's empty edges end, so the canvas is not read back.
      const displayCanvas = cropCanvasByTrimInsets(sourceCanvas, trim);
      return [name, { sourceCanvas, displayCanvas, trim, size, offsetShift }] as const;
    }),
  );
  return { drawing: { icon, options, frames: Object.fromEntries(frames), pixelArt, block } };
};

/** What the editor knows about the sprites before they get the effects. */
type IconFxBase = {
  frameMap: ReadonlyMap<string, IconEditorFrameInfo>;
  trimByFrameName: Record<string, TrimInsets>;
  pendingTextureEdits: Record<string, PendingFrameTextureEdit>;
  offsetEdits: Record<string, IconEditorPoint>;
};

/**
 * The edits that put the effects on the icon. The preview shows them and Apply commits them, so
 * the icon does not change or move when they are applied.
 */
export const iconFxEdits = (
  frames: Record<string, IconFxFrame>,
  { frameMap, trimByFrameName, pendingTextureEdits, offsetEdits }: IconFxBase,
): {
  /** The sprites with effects only. */
  textureEdits: Record<string, PendingFrameTextureEdit>;
  /** Every offset the user has edited, those of the sprites with effects moved along. */
  offsetEdits: Record<string, IconEditorPoint>;
} => {
  const textureEdits: Record<string, PendingFrameTextureEdit> = {};
  const nextOffsets = { ...offsetEdits };
  for (const [name, { sourceCanvas, size, offsetShift, trim }] of Object.entries(frames)) {
    const base = frameMap.get(name);
    if (!base) {
      continue;
    }
    textureEdits[name] = {
      sourceCanvas,
      spriteSize: size,
      spriteSourceSize: size,
      spriteOffset: {
        x: base.spriteOffset.x + offsetShift.x,
        y: base.spriteOffset.y + offsetShift.y,
      },
      textureRotated: base.textureRotated,
      isNewFrame: pendingTextureEdits[name]?.isNewFrame ?? false,
    };
    const moved = offsetEdits[name];
    const trimBefore = trimByFrameName[name];
    if (moved && trimBefore) {
      // An edited offset is the one after the empty edges are cut, and the effects change those.
      const before = mergeAdjustedSpriteOffset({ x: 0, y: 0 }, trimBefore);
      nextOffsets[name] = mergeAdjustedSpriteOffset(
        { x: moved.x - before.x + offsetShift.x, y: moved.y - before.y + offsetShift.y },
        trim,
      );
    }
  }
  return { textureEdits, offsetEdits: nextOffsets };
};
