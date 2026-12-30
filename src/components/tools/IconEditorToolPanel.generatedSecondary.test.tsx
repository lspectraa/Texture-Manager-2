/**
 * @vitest-environment jsdom
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { act } from "react";
import { readFileSync } from "node:fs";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { initAppI18n } from "../../i18n";
import type {
  IconEditorFrameInfo,
  IconEditorFrameTextureUpdate,
  IconEditorPoint,
} from "../../services/tauriIconEditor";
import { IconEditorToolPanel } from "./IconEditorToolPanel";

const mocks = vi.hoisted(() => ({
  getIconEditorSheetInfo: vi.fn(),
  extractIconEditorFrames: vi.fn(),
  saveIconEditorPlist: vi.fn(),
}));

vi.mock("html2canvas", () => ({ default: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("../../services/tauriPicker", () => ({
  pickUserFile: vi.fn(async () => "/game/icons/sheet-uhd.plist"),
  pickUserSaveFile: vi.fn(),
  finalizeUserSave: vi.fn(),
}));
vi.mock("../../services/tauriIconEditor", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../services/tauriIconEditor")>()),
  getIconEditorSheetInfo: mocks.getIconEditorSheetInfo,
  extractIconEditorFrames: mocks.extractIconEditorFrames,
  saveIconEditorPlist: mocks.saveIconEditorPlist,
}));

type Bitmap = { width: number; height: number; data: Uint8ClampedArray };

/** jsdom has no canvas. This one keeps pixels, and its data URLs are keys into `bitmaps`. */
const bitmaps = new Map<string, Bitmap>();
const canvasPixels = new WeakMap<HTMLCanvasElement, Bitmap>();

function toDataUrl(bitmap: Bitmap): string {
  const url = `data:image/png;base64,${bitmap.width}x${bitmap.height}:${[...bitmap.data].join()}`;
  bitmaps.set(url, { ...bitmap, data: bitmap.data.slice() });
  return url;
}

function pixelsOf(canvas: HTMLCanvasElement): Bitmap {
  let pixels = canvasPixels.get(canvas);
  if (!pixels || pixels.width !== canvas.width || pixels.height !== canvas.height) {
    const { width, height } = canvas;
    pixels = { width, height, data: new Uint8ClampedArray(width * height * 4) };
    canvasPixels.set(canvas, pixels);
  }
  return pixels;
}

class ImageStub {
  onload: (() => void) | null = null;
  bitmap: Bitmap = { width: 0, height: 0, data: new Uint8ClampedArray() };
  set src(url: string) {
    this.bitmap = bitmaps.get(url)!;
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

const OUTLINED = [".####.", "#....#", "#.WW.#", ".####."];
/** The hole and one pixel under everything around it, but not outside the outline. */
const OUTLINED_FILL = [".oooo.", "oooooo", "oooooo", ".oooo."];

function drawing(rows: readonly string[]): string {
  const colors: Record<string, number[]> = { "#": [0, 0, 0, 255], W: [255, 255, 255, 255] };
  return toDataUrl({
    width: rows[0].length,
    height: rows.length,
    data: new Uint8ClampedArray(rows.flatMap((row) => [...row].flatMap((key) => colors[key] ?? [0, 0, 0, 0]))),
  });
}

function filledRows({ pngDataUrl }: IconEditorFrameTextureUpdate): string[] {
  const { width, height, data } = bitmaps.get(pngDataUrl)!;
  return Array.from({ length: height }, (_, y) =>
    Array.from({ length: width }, (_, x) => (data[(y * width + x) * 4 + 3] === 255 ? "o" : ".")).join(""),
  );
}

type SheetFrame = { rows: readonly string[]; offset?: IconEditorPoint; rotated?: boolean };

let root: Root;

const button = (name: string): HTMLButtonElement => {
  const found = [...document.querySelectorAll("button")].find((candidate) =>
    [candidate.getAttribute("aria-label"), candidate.textContent?.trim()].includes(name),
  );
  if (!found) {
    throw new Error(`missing button: ${name}`);
  }
  return found;
};

async function click(name: string): Promise<void> {
  await act(async () => {
    button(name).click();
    // Undo, redo and generated sprites reach the state after their images are decoded.
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function openSheet(frames: Record<string, SheetFrame>): Promise<void> {
  mocks.getIconEditorSheetInfo.mockResolvedValue({
    plistPath: "/game/icons/sheet-uhd.plist",
    atlasPath: "/game/icons/sheet-uhd.png",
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
  });
  mocks.extractIconEditorFrames.mockResolvedValue(
    Object.entries(frames).map(([name, { rows }]) => ({ name, pngDataUrl: drawing(rows) })),
  );
  await click("Open sheet");
  await click("Secondary");
}

async function save(): Promise<IconEditorFrameTextureUpdate[]> {
  await act(async () => {
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "s", ctrlKey: true }));
  });
  return mocks.saveIconEditorPlist.mock.lastCall?.[3] ?? [];
}

beforeEach(async () => {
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
  (window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = {};
  window.localStorage.clear();
  window.history.replaceState(null, "", "/?shell=desktop");
  mocks.saveIconEditorPlist.mockReset();
  await initAppI18n("en");
  const container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  await act(async () => root.render(<IconEditorToolPanel />));
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  delete (window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("Generate secondary in the Icon Editor", () => {
  it("replaces the sheet's secondary and saves it at the primary's position", async () => {
    await openSheet({
      "player_01_001.png": { rows: OUTLINED, offset: { x: 2, y: -1.5 } },
      "player_01_2_001.png": { rows: ["WW"], offset: { x: 9, y: 9 }, rotated: true },
    });
    await click("Generate secondary");

    const updates = await save();
    expect(updates).toHaveLength(1);
    expect(filledRows(updates[0])).toEqual(OUTLINED_FILL);
    expect(updates[0]).toMatchObject({
      name: "player_01_2_001.png",
      isNewFrame: false,
      textureRotated: true,
      spriteSize: { width: 6, height: 4 },
      spriteSourceSize: { width: 6, height: 4 },
      spriteOffset: { x: 2, y: -1.5 },
    });
    expect(mocks.saveIconEditorPlist.mock.lastCall?.slice(0, 3)).toEqual([
      "/game/icons/sheet-uhd.plist",
      [],
      [],
    ]);
  });

  it("adds a secondary frame when the sheet has none and leaves the capsule alone", async () => {
    await openSheet({
      "bird_07_001.png": { rows: OUTLINED },
      "bird_07_3_001.png": { rows: ["WW"] },
    });
    await click("Generate secondary");
    await click("Generate secondary");

    const updates = await save();
    expect(updates.map(({ name, isNewFrame }) => ({ name, isNewFrame }))).toEqual([
      { name: "bird_07_2_001.png", isNewFrame: true },
    ]);
  });

  it("follows the outline of the extra sprite", async () => {
    await openSheet({
      "player_01_001.png": { rows: ["WW"] },
      "player_01_extra_001.png": { rows: OUTLINED },
    });
    await click("Generate secondary");
    expect(filledRows((await save())[0])).toEqual(OUTLINED_FILL);
  });

  it("works on the selected robot part and does not use the head's extra sprite for it", async () => {
    await openSheet({
      "robot_05_01_001.png": { rows: ["WW"] },
      "robot_05_01_extra_001.png": { rows: ["########", "#......#", "########"] },
      "robot_05_03_001.png": { rows: OUTLINED, offset: { x: 1, y: 1 } },
    });
    await click("Leg");
    await click("Secondary");
    await click("Generate secondary");

    const updates = await save();
    expect(updates.map(({ name }) => name)).toEqual(["robot_05_03_2_001.png"]);
    expect(updates[0].spriteOffset).toEqual({ x: 1, y: 1 });
    expect(filledRows(updates[0])).toEqual(OUTLINED_FILL);
  });

  it("draws the stroke under the outline, so the outline looks the same", async () => {
    const css = readFileSync("src/App.css", "utf8");
    const cssOrder = (role: string): number =>
      Number(new RegExp(`\\.tm-icon-editor-layer-${role} \\{\\s*z-index: ([\\d.]+)`).exec(css)?.[1]);
    expect(cssOrder("secondary")).toBeGreaterThan(cssOrder("glow"));
    expect(cssOrder("secondary")).toBeLessThan(cssOrder("primary"));
    expect(cssOrder("primary")).toBeLessThan(cssOrder("extra"));

    // Robot and spider parts set their order inline instead.
    await openSheet({
      "robot_05_01_001.png": { rows: OUTLINED },
      "robot_05_01_extra_001.png": { rows: ["WW"] },
    });
    await click("Generate secondary");
    const inlineOrder = (role: string): number[] =>
      [...document.querySelectorAll<HTMLElement>(`.tm-icon-editor-layer-${role}`)].map(
        (element) => Number(element.style.zIndex || NaN),
      );
    expect(inlineOrder("secondary")).toEqual([1]);
    expect(inlineOrder("primary")).toEqual([2]);
    expect(inlineOrder("extra")).toEqual([3]);
  });

  it("can be undone and redone", async () => {
    await openSheet({
      "player_01_001.png": { rows: OUTLINED },
      "player_01_2_001.png": { rows: ["WW"] },
    });
    await click("Generate secondary");
    await click("Undo");
    expect(await save()).toEqual([]);
    expect(mocks.saveIconEditorPlist).not.toHaveBeenCalled();
    await click("Redo");
    expect((await save()).map(({ name }) => name)).toEqual(["player_01_2_001.png"]);
  });

  it.each([
    ["the outline is not closed", ["####", "#..#", "#..#"]],
    ["color 1 covers everything", ["####", "#WW#", "####"]],
  ])("says so and changes nothing when %s", async (_, rows) => {
    await openSheet({ "player_01_001.png": { rows } });
    await click("Generate secondary");
    expect(document.body.textContent).toContain("no see-through area inside a closed outline");
    await save();
    expect(mocks.saveIconEditorPlist).not.toHaveBeenCalled();
  });

  it("is off until there is a primary sprite", async () => {
    await click("Secondary");
    expect(button("Generate secondary").disabled).toBe(true);
    expect(document.body.textContent).toContain("Add a primary sprite for this component first.");
  });
});
