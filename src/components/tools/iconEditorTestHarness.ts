import { act } from "react";
import { vi } from "vitest";
import type {
  IconEditorExtractedFrame,
  IconEditorFrameInfo,
  IconEditorPoint,
  IconEditorSheetInfo,
} from "../../services/tauriIconEditor";

/** What the tests of the Icon Editor share: a canvas that keeps pixels, sheets and buttons. */

export type Bitmap = { width: number; height: number; data: Uint8ClampedArray };

/** jsdom has no canvas. This one keeps pixels, and its data URLs are keys into `bitmaps`. */
const bitmaps = new Map<string, Bitmap>();
const canvasPixels = new WeakMap<HTMLCanvasElement, Bitmap>();

export function toDataUrl(bitmap: Bitmap): string {
  const url = `data:image/png;base64,${bitmap.width}x${bitmap.height}:${[...bitmap.data].join()}`;
  bitmaps.set(url, { ...bitmap, data: bitmap.data.slice() });
  return url;
}

export function bitmapOf(url: string): Bitmap {
  const bitmap = bitmaps.get(url);
  if (!bitmap) {
    throw new Error("not a picture of this test");
  }
  return bitmap;
}

export function pixelsOf(canvas: HTMLCanvasElement): Bitmap {
  let pixels = canvasPixels.get(canvas);
  if (!pixels || pixels.width !== canvas.width || pixels.height !== canvas.height) {
    const { width, height } = canvas;
    pixels = { width, height, data: new Uint8ClampedArray(width * height * 4) };
    canvasPixels.set(canvas, pixels);
  }
  return pixels;
}

/** Pictures decode after a microtask, or when `release` is called while `hold` is on. */
export const imageDecoding = {
  hold: false,
  waiting: [] as (() => void)[],
  release(): void {
    imageDecoding.waiting.splice(0).forEach((finish) => finish());
  },
};

class ImageStub {
  onload: (() => void) | null = null;
  bitmap: Bitmap = { width: 0, height: 0, data: new Uint8ClampedArray() };
  set src(url: string) {
    this.bitmap = bitmapOf(url);
    if (imageDecoding.hold) {
      imageDecoding.waiting.push(() => this.onload?.());
      return;
    }
    queueMicrotask(() => this.onload?.());
  }
  get width(): number {
    return this.bitmap.width;
  }
  get height(): number {
    return this.bitmap.height;
  }
}

function contextFor(canvas: HTMLCanvasElement) {
  const image = (width: number, height: number): Bitmap => ({
    width,
    height,
    data: new Uint8ClampedArray(width * height * 4),
  });
  return {
    canvas,
    clearRect: () => undefined,
    createImageData: image,
    getImageData: () => ({ ...pixelsOf(canvas), data: pixelsOf(canvas).data.slice() }),
    putImageData: (next: Bitmap) => pixelsOf(canvas).data.set(next.data),
    /** Copies without scaling, which is all the editor needs for a UHD sheet. */
    drawImage: (source: HTMLCanvasElement | ImageStub, ...args: number[]) => {
      const from = source instanceof ImageStub ? source.bitmap : pixelsOf(source);
      const [sx, sy, dx, dy] = args.length === 8 ? [args[0], args[1], args[4], args[5]] : [0, 0, ...args];
      const to = pixelsOf(canvas);
      for (let y = 0; y < to.height - dy; y += 1) {
        for (let x = 0; x < to.width - dx; x += 1) {
          if (x + sx < from.width && y + sy < from.height) {
            const at = ((y + sy) * from.width + x + sx) * 4;
            to.data.set(from.data.subarray(at, at + 4), ((y + dy) * to.width + x + dx) * 4);
          }
        }
      }
    },
  };
}

/** Stands in for what jsdom lacks. Undo with `vi.restoreAllMocks` and `vi.unstubAllGlobals`. */
export function stubBrowser(): void {
  imageDecoding.hold = false;
  imageDecoding.waiting = [];
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe(): void {}
      disconnect(): void {}
    },
  );
  vi.stubGlobal("Image", ImageStub);
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (
    this: HTMLCanvasElement,
  ) {
    return contextFor(this) as unknown as null;
  });
  vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockImplementation(function (
    this: HTMLCanvasElement,
  ) {
    return toDataUrl(pixelsOf(this));
  });
}

/** A picture of black (`#`), white (`W`) and empty pixels. */
export function drawing(rows: readonly string[]): string {
  const colors: Record<string, number[]> = { "#": [0, 0, 0, 255], W: [255, 255, 255, 255] };
  return toDataUrl({
    width: rows[0].length,
    height: rows.length,
    data: new Uint8ClampedArray(rows.flatMap((row) => [...row].flatMap((key) => colors[key] ?? [0, 0, 0, 0]))),
  });
}

export type SheetFrame = { rows: readonly string[]; offset?: IconEditorPoint; rotated?: boolean };

/** What the engine answers when the editor opens a sheet of `frames`. */
export function sheetOf(
  plistPath: string,
  frames: Record<string, SheetFrame>,
): { info: IconEditorSheetInfo; extracted: IconEditorExtractedFrame[] } {
  return {
    info: {
      plistPath,
      atlasPath: plistPath.replace(/\.plist$/, ".png"),
      atlasSize: { width: 64, height: 64 },
      frames: Object.entries(frames).map(([name, { rows, offset, rotated }]): IconEditorFrameInfo => {
        const size = { width: rows[0].length, height: rows.length };
        return {
          name,
          textureRect: { x: 0, y: 0, ...size },
          spriteSize: size,
          spriteSourceSize: size,
          spriteOffset: offset ?? { x: 0, y: 0 },
          textureRotated: rotated ?? false,
        };
      }),
    },
    extracted: Object.entries(frames).map(([name, { rows }]) => ({ name, pngDataUrl: drawing(rows) })),
  };
}

/** Lets what is waiting finish: promises, and with fake timers what is due by now. */
export const settle = async (): Promise<void> => {
  if (vi.isFakeTimers()) {
    await vi.advanceTimersByTimeAsync(0);
    return;
  }
  await new Promise((resolve) => setTimeout(resolve, 0));
};

export const button = (name: string): HTMLButtonElement => {
  const found = [...document.querySelectorAll("button")].find((candidate) =>
    [candidate.getAttribute("aria-label"), candidate.textContent?.trim()].includes(name),
  );
  if (!found) {
    throw new Error(`missing button: ${name}`);
  }
  return found;
};

export async function click(name: string): Promise<void> {
  await act(async () => {
    button(name).click();
    // Undo, redo and generated sprites reach the state after their images are decoded.
    await settle();
  });
}
