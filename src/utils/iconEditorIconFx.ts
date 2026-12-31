import {
  hasMassFxSpriteType,
  massFxStyleDoesSomething,
  type MassFxOptions,
} from "../domain/massFx";
import type { IconEditorIconFx } from "../services/iconEditorHistory";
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

/**
 * The icon the effects are drawn on: the sprites the editor holds for it, edits included and
 * effects left out. Whatever is changed, the effects start from these again.
 */
export type IconFxIcon = { sprites: IconFxSprite[] };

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

/** The options the effects are drawn with, or `null` while the icon has none. */
export const iconFxStyleOf = ({ options, on }: IconEditorIconFx): MassFxOptions | null =>
  on && massFxStyleDoesSomething(options.style) && hasMassFxSpriteType(options) ? options : null;

/** The same for as long as the icon looks the same, wherever its sprites are placed. */
export const iconFxIconKey = ({ sprites }: IconFxIcon): string =>
  JSON.stringify(sprites.map(({ name, pngDataUrl }) => [name, pngDataUrl]));

/**
 * What a drawing has for the sprites the editor holds now. A sprite that is another picture than
 * the one it was drawn from is left out, so no effects end up on what they were not made for.
 */
export const iconFxFramesOf = (
  { icon, frames }: IconFxDrawing,
  spriteCanvas: (frameName: string) => HTMLCanvasElement | undefined,
): Record<string, IconFxFrame> => {
  const current: Record<string, IconFxFrame> = {};
  for (const { name, pngDataUrl } of icon.sprites) {
    const canvas = spriteCanvas(name);
    if (frames[name] && canvas && canvasToPngDataUrl(canvas) === pngDataUrl) {
      current[name] = frames[name];
    }
  }
  return current;
};

/** Draws the style on the icon. `null` when there is no engine to ask. */
export const drawIconFx = async (
  icon: IconFxIcon,
  options: MassFxOptions,
): Promise<{ drawing: IconFxDrawing } | { error: string } | null> => {
  const answer = await renderIconFx({ sprites: icon.sprites, options });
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

const NO_TRIM: TrimInsets = { left: 0, top: 0, right: 0, bottom: 0 };

/** What the editor knows about the sprites before they get the effects. */
type IconFxBase = {
  frameMap: ReadonlyMap<string, IconEditorFrameInfo>;
  trimByFrameName: Record<string, TrimInsets>;
  pendingTextureEdits: Record<string, PendingFrameTextureEdit>;
  offsetEdits: Record<string, IconEditorPoint>;
};

export type IconFxEdits = {
  /** The sprites with effects only. */
  textureEdits: Record<string, PendingFrameTextureEdit>;
  /** Every offset the user has edited, those of the sprites with effects moved along. */
  offsetEdits: Record<string, IconEditorPoint>;
  /** Where each sprite with effects is. */
  offsets: Record<string, IconEditorPoint>;
};

/**
 * The icon with the effects, as edits of its sprites. The stage shows them and a save writes them,
 * so what is saved is what was seen. They never become edits the editor goes on from.
 */
export const iconFxEdits = (
  frames: Record<string, IconFxFrame>,
  { frameMap, trimByFrameName, pendingTextureEdits, offsetEdits }: IconFxBase,
): IconFxEdits => {
  const textureEdits: Record<string, PendingFrameTextureEdit> = {};
  const nextOffsets = { ...offsetEdits };
  const offsets: Record<string, IconEditorPoint> = {};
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
    offsets[name] =
      nextOffsets[name] ?? mergeAdjustedSpriteOffset(textureEdits[name].spriteOffset, trim);
  }
  return { textureEdits, offsetEdits: nextOffsets, offsets };
};

/**
 * What the file of the open sheet got from Icon FX: the effects, and the sprites below them. The
 * file only has the pictures with the effects, so the editor goes on from these sprites.
 */
export type SavedIconFx = {
  iconFx: IconEditorIconFx;
  originals: Record<string, PendingFrameTextureEdit>;
};

/** The sprites of `frames` as they are without the effects, where the user has them now. */
export const iconFxOriginals = (
  frames: Record<string, IconFxFrame>,
  spriteCanvas: (frameName: string) => HTMLCanvasElement | undefined,
  { frameMap, trimByFrameName, offsetEdits }: IconFxBase,
): Record<string, PendingFrameTextureEdit> => {
  const originals: Record<string, PendingFrameTextureEdit> = {};
  for (const name of Object.keys(frames)) {
    const base = frameMap.get(name);
    const sourceCanvas = spriteCanvas(name);
    if (!base || !sourceCanvas) {
      continue;
    }
    const moved = offsetEdits[name];
    const trimmed = mergeAdjustedSpriteOffset({ x: 0, y: 0 }, trimByFrameName[name] ?? NO_TRIM);
    originals[name] = {
      sourceCanvas,
      spriteSize: base.spriteSize,
      spriteSourceSize: base.spriteSourceSize,
      // An edited offset is the one after the empty edges are cut, and these still have them.
      spriteOffset: moved
        ? { x: moved.x - trimmed.x, y: moved.y - trimmed.y }
        : base.spriteOffset,
      textureRotated: base.textureRotated,
      isNewFrame: false,
    };
  }
  return originals;
};

/** Whether two edits give a sprite the same picture in the same place. */
export const sameTextureEdit = (
  a: PendingFrameTextureEdit,
  b: PendingFrameTextureEdit,
): boolean =>
  a === b ||
  (a.spriteOffset.x === b.spriteOffset.x &&
    a.spriteOffset.y === b.spriteOffset.y &&
    canvasToPngDataUrl(a.sourceCanvas) === canvasToPngDataUrl(b.sourceCanvas));
