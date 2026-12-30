import { getAppI18n } from "../i18n";
import type { IconEditorPoint, IconEditorSize } from "../services/tauriIconEditor";

/** A sprite the user changed, kept until the sheet is saved. */
export type PendingFrameTextureEdit = {
  sourceCanvas: HTMLCanvasElement;
  spriteSize: IconEditorSize;
  spriteSourceSize: IconEditorSize;
  spriteOffset: IconEditorPoint;
  textureRotated: boolean;
  isNewFrame: boolean;
};

/** Alpha trim insets from full image edges (matches `merger::trim_transparent_edges` semantics). */
export type TrimInsets = { left: number; top: number; right: number; bottom: number };

export function trimTransparentEdgesFromCanvas(canvas: HTMLCanvasElement): TrimInsets {
  const width = canvas.width;
  const height = canvas.height;
  if (width === 0 || height === 0) {
    return { left: 0, top: 0, right: 0, bottom: 0 };
  }
  const context = canvas.getContext("2d");
  if (!context) {
    return { left: 0, top: 0, right: 0, bottom: 0 };
  }
  const imageData = context.getImageData(0, 0, width, height);
  const pixels = imageData.data;
  let minX = width;
  let minY = height;
  let maxX = 0;
  let maxY = 0;
  let found = false;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const alpha = pixels[(y * width + x) * 4 + 3];
      if (alpha === 0) {
        continue;
      }
      found = true;
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
    }
  }
  if (!found) {
    return {
      left: 0,
      top: 0,
      right: Math.max(0, width - 1),
      bottom: Math.max(0, height - 1),
    };
  }
  return {
    left: minX,
    top: minY,
    right: width - (maxX + 1),
    bottom: height - (maxY + 1),
  };
}

/** Crop to alpha bounds using insets from `trimTransparentEdgesFromCanvas` (matches merger trim). */
export function cropCanvasByTrimInsets(source: HTMLCanvasElement, trim: TrimInsets): HTMLCanvasElement {
  const w = source.width - trim.left - trim.right;
  const h = source.height - trim.top - trim.bottom;
  if (w < 1 || h < 1) {
    return source;
  }
  const out = document.createElement("canvas");
  out.width = w;
  out.height = h;
  const context = out.getContext("2d");
  if (!context) {
    return source;
  }
  context.imageSmoothingEnabled = false;
  context.drawImage(source, trim.left, trim.top, w, h, 0, 0, w, h);
  return out;
}

/** Same merge-time adjustment as `merger::merge_plist_from_memory` / `merge_single_plist`. */
export function mergeAdjustedSpriteOffset(original: IconEditorPoint, trim: TrimInsets): IconEditorPoint {
  return {
    x: original.x + trim.left / 2 - trim.right / 2,
    y: original.y - trim.top / 2 + trim.bottom / 2,
  };
}

export const buildCanvasFromDataUrl = async (pngDataUrl: string): Promise<HTMLCanvasElement> => {
  const image = await new Promise<HTMLImageElement>((resolve, reject) => {
    const next = new Image();
    next.onload = () => resolve(next);
    next.onerror = () =>
      reject(
        new Error(
          getAppI18n().t("errors:iconEditor.decodeFrameFailed"),
        ),
      );
    next.src = pngDataUrl;
  });
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, image.width);
  canvas.height = Math.max(1, image.height);
  const context = canvas.getContext("2d");
  if (!context) {
    throw new Error(getAppI18n().t("errors:iconEditor.allocateCanvasFailed"));
  }
  context.imageSmoothingEnabled = false;
  context.drawImage(image, 0, 0);
  return canvas;
};

/**
 * The PNG each sprite canvas was read from or written to. A canvas stores colors multiplied by
 * their alpha, so reading its pixels back changes see-through ones a little. Sprite canvases are
 * never drawn on once they are filled, which is what keeps this true.
 */
const pngOfCanvas = new WeakMap<HTMLCanvasElement, string>();

/**
 * Like `buildCanvasFromDataUrl`, for a PNG that came from the engine or from `canvasToPngDataUrl`:
 * the canvas keeps it, so the sprite can be saved without any loss.
 */
export const buildCanvasFromSpritePng = async (pngDataUrl: string): Promise<HTMLCanvasElement> => {
  const canvas = await buildCanvasFromDataUrl(pngDataUrl);
  pngOfCanvas.set(canvas, pngDataUrl);
  return canvas;
};

export const canvasToPngDataUrl = (canvas: HTMLCanvasElement): string => {
  let pngDataUrl = pngOfCanvas.get(canvas);
  if (pngDataUrl === undefined) {
    pngDataUrl = canvas.toDataURL("image/png");
    pngOfCanvas.set(canvas, pngDataUrl);
  }
  return pngDataUrl;
};
