/**
 * @vitest-environment jsdom
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ICON_FX_STORAGE_KEY,
  MASS_FX_STORAGE_KEY,
  defaultMassFxEffect,
  defaultMassFxOptions,
  type MassFxEffect,
  type MassFxOptions,
  type MassFxSpriteType,
} from "../../domain/massFx";
import { removeFromCustomPatterns } from "../../hooks/useCustomPatterns";
import { initAppI18n } from "../../i18n";
import type { CustomPattern } from "../../services/tauriCustomPatterns";
import type { IconFxRequest, IconFxResult, IconFxSprite } from "../../services/tauriIconFx";
import type {
  IconEditorFrameTextureUpdate,
  IconEditorPoint,
} from "../../services/tauriIconEditor";
import { mergeAdjustedSpriteOffset } from "../../utils/iconEditorCanvas";
import { IconEditorToolPanel } from "./IconEditorToolPanel";
import {
  bitmapOf,
  button,
  click,
  drawing,
  imageDecoding,
  pixelsOf,
  settle,
  stubBrowser,
  toDataUrl,
  type SheetFrame,
} from "./iconEditorTestHarness";

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  pickUserFile: vi.fn(),
  getIconEditorSheetInfo: vi.fn(),
  extractIconEditorFrames: vi.fn(),
  saveIconEditorPlist: vi.fn(),
  copyIconEditorSheet: vi.fn(),
  renameIconEditorSheet: vi.fn(),
  getIconEditorPngDataUrl: vi.fn(),
  pickUserSaveFile: vi.fn(),
  generateIconGlowFromPng: vi.fn(),
  html2canvas: vi.fn(),
}));

vi.mock("html2canvas", () => ({ default: mocks.html2canvas }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.invoke }));
vi.mock("../../services/tauriPicker", () => ({
  pickUserFile: mocks.pickUserFile,
  pickUserSaveFile: mocks.pickUserSaveFile,
  finalizeUserSave: vi.fn(),
}));
vi.mock("../../services/tauriIconGlow", () => ({
  generateIconGlowFromPng: mocks.generateIconGlowFromPng,
}));
vi.mock("../../services/tauriIconEditor", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../services/tauriIconEditor")>()),
  getIconEditorSheetInfo: mocks.getIconEditorSheetInfo,
  extractIconEditorFrames: mocks.extractIconEditorFrames,
  saveIconEditorPlist: mocks.saveIconEditorPlist,
  copyIconEditorSheet: mocks.copyIconEditorSheet,
  renameIconEditorSheet: mocks.renameIconEditorSheet,
  getIconEditorPngDataUrl: mocks.getIconEditorPngDataUrl,
}));

const PLIST = "/game/icons/player_01-uhd.plist";
const OTHER_PLIST = "/game/icons/player_02-uhd.plist";
const PRIMARY = "player_01_001.png";
/** The switch below the controls. */
const ON_ICON = "Effects on this icon";
/** Three empty edges, so that the offset the stage shows is not the one in the plist. */
const SPRITE = ["#W..", "W#..", "...."];
/** A picture the user imports for the primary sprite. */
const IMPORTED = ["##W"];
const ICON: Record<string, SheetFrame> = {
  "player_01_001.png": { rows: SPRITE, offset: { x: 2, y: -1.5 }, rotated: true },
  "player_01_2_001.png": { rows: ["WW"] },
  "player_01_extra_001.png": { rows: ["#"] },
  "player_01_glow_001.png": { rows: ["W", "W"] },
};

/** The kind of a sprite, as `SpriteType::of` in the engine reads it from the name. */
const typeOf = (name: string): MassFxSpriteType =>
  /_2_001/.test(name)
    ? "secondary"
    : /_(3|extra)_001/.test(name)
      ? "extra"
      : /_glow_001/.test(name)
        ? "glow"
        : "primary";

const strokeSize = ({ style }: MassFxOptions): number =>
  style.effects.reduce((size, effect) => (effect.type === "stroke" && effect.enabled ? effect.size : size), 0);

/**
 * Stands in for the engine: a sprite grows by a filled edge, one pixel wide but three at the bottom,
 * whose red channel is the size of the stroke. So a picture tells which style it was drawn with, and
 * how many times.
 */
function engine({ sprites, options }: IconFxRequest): IconFxResult {
  return {
    pixelArt: false,
    block: 1,
    sprites: sprites
      .filter(({ name }) => options.spriteTypes[typeOf(name)])
      .map(({ name, pngDataUrl }) => {
        const from = bitmapOf(pngDataUrl);
        const [width, height] = [from.width + 2, from.height + 4];
        const data = new Uint8ClampedArray(width * height * 4);
        for (let at = 0; at < data.length; at += 4) {
          data.set([strokeSize(options), 0, 0, 255], at);
        }
        for (let y = 0; y < from.height; y += 1) {
          const row = y * from.width * 4;
          data.set(from.data.subarray(row, row + from.width * 4), ((y + 1) * width + 1) * 4);
        }
        return {
          name,
          pngDataUrl: toDataUrl({ width, height, data }),
          size: { width, height },
          offsetShift: { x: 0, y: -1 },
          // The edge is filled all around.
          trim: { left: 0, top: 0, right: 0, bottom: 0 },
        };
      }),
  };
}

/** The styled picture of a sprite drawn with `rows`. */
const styled = (rows: readonly string[], size: number): string =>
  engine({
    sprites: [{ name: "a_1_001.png", pngDataUrl: drawing(rows) }],
    options: {
      style: { effects: [{ type: "stroke", enabled: true, size }] },
      spriteTypes: { primary: true },
    } as unknown as MassFxOptions,
  }).sprites[0].pngDataUrl;

let root: Root;
/** Engine answers that wait for the test, in the order they were asked for, while `held` is on. */
let held = false;
let answers: ((error?: string) => Promise<void>)[] = [];

/** What goes to the engine: the sprites of the icon, or the token it gave for them before. */
type DrawRequest = Omit<IconFxRequest, "sprites"> & { sprites?: IconFxSprite[]; token?: string };

/**
 * The sprites the engine holds, by the token it gave for them. Like the app, it holds them for
 * longer than one test, and so does the editor's memory of what it sent.
 */
const kept = new Map<string, IconFxSprite[]>();
/** The token of every set of sprites the engine has seen. */
const tokens = new Map<string, string>();
const tokenOf = (sprites: IconFxSprite[]): string => {
  const key = JSON.stringify(sprites);
  const token = tokens.get(key) ?? `sprites-${tokens.size + 1}`;
  tokens.set(key, token);
  return token;
};
/** What the engine was asked to draw, the sprites of a token looked up. */
let drawn: IconFxRequest[] = [];

const requests = (): IconFxRequest[] => drawn;
const lastRequest = (): IconFxRequest => requests()[requests().length - 1];
/** The requests that carried sprites and not just their token. */
const requestsWithSprites = (): DrawRequest[] =>
  mocks.invoke.mock.calls
    .filter(([command, request]) => command === "icon_fx_draw_cmd" && (request as DrawRequest).sprites)
    .map(([, request]) => request as DrawRequest);

/** The patterns the user added, as the engine lists them. */
const LAVA: CustomPattern = {
  id: "a".repeat(32),
  name: "Lava",
  width: 1,
  height: 1,
  thumb: "data:image/png;base64,",
};

/** Lets the answers that are ready reach the editor. The effects themselves wait for no time. */
async function pause(ms = 30): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

type FileFrame = { png: string; offset: IconEditorPoint; rotated: boolean };
/** The sheets on the disk, by path. */
let disk: Record<string, Record<string, FileFrame>> = {};

/** Cuts the empty edges of a sprite, as the engine does when it packs a sheet. */
function packed(png: string, offset: IconEditorPoint): FileFrame {
  const { width, height, data } = bitmapOf(png);
  const filled = [...Array(width * height).keys()].filter((at) => data[at * 4 + 3] > 0);
  const [xs, ys] = [filled.map((at) => at % width), filled.map((at) => Math.floor(at / width))];
  const [left, top] = [Math.min(...xs), Math.min(...ys)];
  const [right, bottom] = [width - 1 - Math.max(...xs), height - 1 - Math.max(...ys)];
  const size = { width: width - left - right, height: height - top - bottom };
  const pixels = new Uint8ClampedArray(size.width * size.height * 4);
  for (let y = 0; y < size.height; y += 1) {
    const from = ((y + top) * width + left) * 4;
    pixels.set(data.subarray(from, from + size.width * 4), y * size.width * 4);
  }
  return {
    png: toDataUrl({ ...size, data: pixels }),
    offset: mergeAdjustedSpriteOffset(offset, { left, top, right, bottom }),
    rotated: false,
  };
}

type SheetChanges = [
  offsets: { name: string; spriteOffset: IconEditorPoint }[],
  removed: string[],
  sprites: IconEditorFrameTextureUpdate[],
];

/** What `icon_editor_save_plist` makes of a sheet, its refusals included. */
function changed(
  sheet: Record<string, FileFrame>,
  [offsets, removed, sprites]: SheetChanges,
): Record<string, FileFrame> {
  const frames = Object.fromEntries(
    Object.entries(sheet)
      .filter(([name]) => !removed.includes(name))
      .map(([name, { png, offset }]) => [name, packed(png, offset)]),
  );
  for (const { name, pngDataUrl, spriteOffset, isNewFrame } of sprites) {
    if (!isNewFrame && !frames[name]) throw new Error(`frame ${name} not found in plist`);
    if (isNewFrame && frames[name]) throw new Error("frame already exists in gamesheet plist");
    frames[name] = packed(pngDataUrl, spriteOffset);
  }
  for (const { name, spriteOffset } of offsets) {
    if (frames[name]) frames[name] = { ...frames[name], offset: spriteOffset };
  }
  return frames;
}

async function openSheet(frames: Record<string, SheetFrame>, plistPath = PLIST): Promise<void> {
  disk[plistPath] = Object.fromEntries(
    Object.entries(frames).map(([name, { rows, offset, rotated }]) => [
      name,
      { png: drawing(rows), offset: offset ?? { x: 0, y: 0 }, rotated: rotated ?? false },
    ]),
  );
  mocks.pickUserFile.mockResolvedValue(plistPath);
  await click("Open sheet");
}

function checkbox(label: string): HTMLInputElement {
  const found = [...document.querySelectorAll<HTMLElement>(".tm-chk")].find(
    (node) =>
      node.querySelector(".tm-chk-lab")?.textContent === label ||
      node.querySelector("input")?.getAttribute("aria-label") === label,
  );
  const input = found?.querySelector("input");
  if (!input) throw new Error(`missing checkbox ${label}`);
  return input;
}

async function toggle(label: string): Promise<void> {
  await act(async () => checkbox(label).click());
}

/** The number of the Size slider on the page that is open. */
function sizeField(): HTMLInputElement {
  const caption = [...document.querySelectorAll<HTMLLabelElement>(".tm-fx-editor label.tm-sld-lab")].find(
    (node) => node.textContent === "Size",
  );
  return document.getElementById(caption!.htmlFor) as HTMLInputElement;
}

const sizeSlider = (): HTMLInputElement =>
  sizeField().closest(".tm-fx-sld")!.querySelector<HTMLInputElement>('input[type="range"]')!;

async function enter(input: HTMLInputElement, value: string): Promise<void> {
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  await act(async () => {
    setValue?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

/** Types into the Size of the open Stroke page. */
const setStrokeSize = (size: number): Promise<void> => enter(sizeField(), String(size));
/** One step of a drag of the Size slider. */
const setSlider = (slider: HTMLInputElement, size: number): Promise<void> =>
  enter(slider, String(size));

/** Imports `IMPORTED` as the primary sprite. */
async function importPrimary(): Promise<void> {
  mocks.pickUserFile.mockResolvedValue("/pictures/new.png");
  await click("Import Primary frame");
}

/** Gives the sheet another name. */
async function renameTo(stem: string): Promise<void> {
  await enter(document.querySelector<HTMLInputElement>(".tm-icon-editor-rename input")!, stem);
  await click("Rename sheet");
}

/** Opens a sheet, then puts a stroke of 3 px on it in Icon FX, and waits for the effects. */
async function openWithStroke(frames: Record<string, SheetFrame> = ICON): Promise<void> {
  await openSheet(frames);
  await click("Icon FX");
  await toggle("Switch Stroke on or off");
  await pause();
}

type StageSprite = { png: string; left: string; top: string };

/** What the stage draws for a frame. */
function onStage(frameName: string): StageSprite {
  const layer = document.querySelector<HTMLElement>(`.tm-icon-editor-layer[data-frame-name="${frameName}"]`);
  const canvas = layer?.querySelector("canvas");
  if (!layer || !canvas) throw new Error(`not on the stage: ${frameName}`);
  return { png: toDataUrl(pixelsOf(canvas)), left: layer.style.left, top: layer.style.top };
}

const notice = (): string => document.querySelector(".tm-icon-fx-notice")?.textContent ?? "";

const press = async (target: EventTarget, init: KeyboardEventInit): Promise<void> => {
  await act(async () => {
    target.dispatchEvent(new KeyboardEvent("keydown", { ctrlKey: true, bubbles: true, cancelable: true, ...init }));
    await settle();
  });
};

/** The frames whose sprites were written. */
const names = (sprites: readonly { name: string }[]): string[] => sprites.map(({ name }) => name).sort();

/** Ctrl+S. Returns the offsets and the sprites that were written. */
async function save(): Promise<{ offsets: unknown[]; sprites: IconEditorFrameTextureUpdate[] }> {
  mocks.saveIconEditorPlist.mockClear();
  await press(window, { key: "s" });
  await pause();
  const call = mocks.saveIconEditorPlist.mock.lastCall;
  return { offsets: call?.[1] ?? [], sprites: call?.[3] ?? [] };
}

/** The stroke Icon FX is set to, as the controls show it and the next session gets it. */
const keptSize = (): number =>
  strokeSize(JSON.parse(window.localStorage.getItem(ICON_FX_STORAGE_KEY)!) as MassFxOptions);

/** The sprite of `rows` without its empty edges, as the stage and a packed sheet have it. */
const bare = (rows: readonly string[]): string => packed(drawing(rows), { x: 0, y: 0 }).png;

const toolbarError = (): string =>
  document.querySelector(".tm-icon-editor-error-link")?.textContent ?? "";
const saveStatus = (): string =>
  document.querySelector(".tm-icon-editor-viewport-hud-save")?.textContent?.trim() ?? "";
const buttonNames = (): string[] =>
  [...document.querySelectorAll("button")].map(
    (node) => node.getAttribute("aria-label") ?? node.textContent ?? "",
  );

async function render(shell: "desktop" | "mobile"): Promise<void> {
  window.history.replaceState(null, "", `/?shell=${shell}`);
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root.render(<IconEditorToolPanel />));
}

beforeEach(async () => {
  vi.useFakeTimers();
  stubBrowser();
  held = false;
  answers = [];
  drawn = [];
  disk = {};
  Object.values(mocks).forEach((mock) => mock.mockReset());
  mocks.getIconEditorSheetInfo.mockImplementation(async (plistPath: string) => ({
    plistPath,
    atlasPath: plistPath.replace(/\.plist$/, ".png"),
    atlasSize: { width: 64, height: 64 },
    frames: Object.entries(disk[plistPath]).map(([name, { png, offset, rotated }]) => {
      const { width, height } = bitmapOf(png);
      return {
        name,
        textureRect: { x: 0, y: 0, width, height },
        spriteSize: { width, height },
        spriteSourceSize: { width, height },
        spriteOffset: offset,
        textureRotated: rotated,
      };
    }),
  }));
  mocks.extractIconEditorFrames.mockImplementation(async (plistPath: string) =>
    Object.entries(disk[plistPath]).map(([name, { png }]) => ({ name, pngDataUrl: png })),
  );
  mocks.getIconEditorPngDataUrl.mockResolvedValue(drawing(IMPORTED));
  mocks.saveIconEditorPlist.mockImplementation(async (path: string, ...changes: SheetChanges) => {
    disk[path] = changed(disk[path], changes);
  });
  mocks.copyIconEditorSheet.mockImplementation(
    async (from: string, plistPath: string, ...changes: SheetChanges) => {
      disk[plistPath] = changed(disk[from], changes);
      return { plistPath };
    },
  );
  mocks.renameIconEditorSheet.mockImplementation(async (from: string, stem: string) => {
    const plistPath = from.replace(/[^/]+$/, `${stem}.plist`);
    const number = (path: string): string => /player_\d+/.exec(path)![0];
    disk[plistPath] = Object.fromEntries(
      Object.entries(disk[from]).map(([name, frame]) => [
        name.replace(number(from), number(plistPath)),
        frame,
      ]),
    );
    delete disk[from];
    return { plistPath };
  });
  mocks.invoke.mockImplementation((command: string, { sprites, token, ...rest }: DrawRequest) => {
    if (command === "custom_patterns_list_cmd") {
      return Promise.resolve([LAVA]);
    }
    if (command !== "icon_fx_draw_cmd") {
      return Promise.resolve(undefined);
    }
    const known = sprites ?? kept.get(token ?? "");
    if (!known) {
      // The engine has let go of these sprites and wants them again.
      return Promise.resolve({ token, result: null });
    }
    const request: IconFxRequest = { ...rest, sprites: known };
    const answer = (): { token: string; result: IconFxResult } => {
      kept.set(tokenOf(known), known);
      return { token: tokenOf(known), result: engine(request) };
    };
    drawn.push(request);
    if (!held) {
      return Promise.resolve(answer());
    }
    return new Promise((resolve, reject) => {
      answers.push(async (error) => {
        await act(async () => {
          if (error) reject(error);
          else resolve(answer());
          await settle();
        });
      });
    });
  });
  (window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = {};
  window.localStorage.clear();
  await initAppI18n("en");
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  delete (window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("Icon FX in the Icon Editor", () => {
  beforeEach(() => render("desktop"));

  it("offers every effect of Mass FX, and only the primary sprite is on", async () => {
    await openSheet(ICON);
    await click("Icon FX");
    expect([...document.querySelectorAll(".tm-fx-row-name")].map((node) => node.textContent)).toEqual([
      "Blending Options",
      "Bevel & Emboss",
      "Stroke",
      "Inner Shadow",
      "Inner Glow",
      "Satin",
      "Color Overlay",
      "Gradient Overlay",
      "Pattern Overlay",
      "Outer Glow",
      "Drop Shadow",
    ]);
    expect(
      ["Primary", "Secondary", "Extra", "Glow"].map((name) => checkbox(name).checked),
    ).toEqual([true, false, false, false]);

    // Nothing to draw yet, so the engine is not asked and there is nothing to switch on.
    await pause();
    expect(requests()).toEqual([]);
    expect(notice()).toBe("Switch on an effect. It goes on this icon right away.");
    expect(checkbox(ON_ICON).disabled).toBe(true);
  });

  it("puts a change on the icon by itself, without a button for it", async () => {
    await openSheet(ICON);
    const before = Object.keys(ICON).map(onStage);
    await click("Icon FX");
    expect(buttonNames().filter((name) => /apply/i.test(name))).toEqual([]);
    await toggle("Switch Stroke on or off");
    await pause();

    // The engine gets the sprites as they are in the sheet and clears loose pixels itself.
    expect(lastRequest()).not.toHaveProperty("sheet");
    expect(Object.fromEntries(lastRequest().sprites.map((sprite) => [sprite.name, sprite.pngDataUrl]))).toEqual(
      Object.fromEntries(Object.entries(ICON).map(([name, { rows }]) => [name, drawing(rows)])),
    );
    expect(onStage(PRIMARY).png).toBe(styled(SPRITE, 3));
    expect(Object.keys(ICON).slice(1).map(onStage).map(({ png }) => png)).toEqual(
      before.slice(1).map(({ png }) => png),
    );
    expect(notice()).toBe("The effects are on this icon. Save it to keep them.");
    expect(checkbox(ON_ICON).checked).toBe(true);

    // They are part of the icon and not of the tab.
    await click("Inspector");
    expect(onStage(PRIMARY).png).toBe(styled(SPRITE, 3));
  });

  it("changes nothing on an icon when Icon FX is only opened", async () => {
    await openWithStroke();
    const other: Record<string, SheetFrame> = { [PRIMARY]: { rows: ["W#W"] } };
    await openSheet(other, OTHER_PLIST);
    // The controls still have the style of the last icon, and this icon does not.
    await click("Inspector");
    await click("Icon FX");
    await pause(1000);
    expect(sizeField().value).toBe("3");
    expect(onStage(PRIMARY).png).toBe(drawing(["W#W"]));
    expect(notice()).toBe(
      "The effects are off on this icon. Change a setting or switch them on to use this style.",
    );
    expect(button("Undo").disabled).toBe(true);
    expect(saveStatus()).toBe("Saved");
    await save();
    expect(mocks.saveIconEditorPlist).not.toHaveBeenCalled();

    // A value that is entered again is no change. Another one is.
    await setStrokeSize(3);
    await pause();
    expect(onStage(PRIMARY).png).toBe(drawing(["W#W"]));
    await setStrokeSize(4);
    await pause();
    expect(onStage(PRIMARY).png).toBe(styled(["W#W"], 4));
  });

  it("draws every change from the original icon, so effects never add up", async () => {
    await openWithStroke();
    for (const size of [5, 9, 2]) {
      await setStrokeSize(size);
      await pause();
      expect(onStage(PRIMARY).png).toBe(styled(SPRITE, size));
    }
    expect(requests()).toHaveLength(4);
    for (const { sprites } of requests()) {
      expect(sprites.find(({ name }) => name === PRIMARY)?.pngDataUrl).toBe(drawing(SPRITE));
    }
  });

  it("draws at the icon's own size, and has no option to scale with the quality", async () => {
    await openWithStroke();
    expect(document.querySelector(".tm-icon-fx")?.textContent).not.toContain("quality");
    expect(document.querySelector(".tm-icon-fx")?.textContent).toContain("Pixel art");
    expect(lastRequest()).not.toHaveProperty("sheet");
    expect(lastRequest().options.scaleWithQuality).toBe(false);
    // A reset goes back to the defaults of Icon FX, not to those of a whole pack.
    await click("Reset style");
    await toggle("Switch Stroke on or off");
    await pause();
    expect(lastRequest().options.scaleWithQuality).toBe(false);
  });

  it("brings a style saved before the limits to them", async () => {
    await act(async () => root.unmount());
    const saved = defaultMassFxOptions();
    const effects: MassFxEffect[] = [
      { ...defaultMassFxEffect("stroke"), size: 120 },
      { ...defaultMassFxEffect("dropShadow"), distance: 900, size: 12, opacity: 80 },
    ];
    saved.style.effects = effects;
    expect(saved.scaleWithQuality).toBe(true);
    window.localStorage.setItem(ICON_FX_STORAGE_KEY, JSON.stringify(saved));
    window.localStorage.setItem(MASS_FX_STORAGE_KEY, JSON.stringify(saved));
    await render("desktop");
    await openSheet(ICON);
    await click("Icon FX");
    await toggle(ON_ICON);
    await pause();

    const fitted = [
      { ...effects[0], size: 50 },
      { ...effects[1], distance: 50, size: 12, opacity: 80 },
    ];
    expect(lastRequest().options).toMatchObject({ scaleWithQuality: false, style: { effects: fitted } });
    expect(sizeField().value).toBe("50");
    expect(JSON.parse(window.localStorage.getItem(ICON_FX_STORAGE_KEY)!)).toMatchObject({
      style: { effects: fitted },
    });
    // The style of Mass FX is another one and has other limits.
    expect(JSON.parse(window.localStorage.getItem(MASS_FX_STORAGE_KEY)!)).toEqual(saved);
  });

  it("draws the default again after a double-click on a slider", async () => {
    await openWithStroke();
    await setStrokeSize(9);
    await pause();
    expect(onStage(PRIMARY).png).toBe(styled(SPRITE, 9));
    await act(async () => {
      sizeSlider().dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    });
    await pause();
    expect(strokeSize(lastRequest().options)).toBe(3);
    expect(onStage(PRIMARY).png).toBe(styled(SPRITE, 3));
  });

  it("draws every step of the buttons beside a slider", async () => {
    await openWithStroke();
    await click("Increase Size by 1");
    await pause();
    expect(onStage(PRIMARY).png).toBe(styled(SPRITE, 4));
    await click("Decrease Size by 1");
    await click("Decrease Size by 1");
    await pause();
    expect(onStage(PRIMARY).png).toBe(styled(SPRITE, 2));
  });

  it("draws the icon again when a pattern of the style is removed, also for a save", async () => {
    await act(async () => root.unmount());
    const saved = defaultMassFxOptions();
    const overlay = defaultMassFxEffect("patternOverlay");
    saved.style.effects = [
      defaultMassFxEffect("stroke"),
      { ...overlay, fill: { ...overlay.fill, pattern: "custom", customId: LAVA.id } },
    ];
    window.localStorage.setItem(ICON_FX_STORAGE_KEY, JSON.stringify(saved));
    await render("desktop");
    await openSheet(ICON);
    await click("Icon FX");
    await toggle(ON_ICON);
    await pause();
    expect(requests()).toHaveLength(1);
    expect(document.querySelector(".tm-fx-missing-pattern")).toBeNull();

    // Held, so that the drawing on the stage is still the one with the pattern.
    held = true;
    await act(async () => {
      await removeFromCustomPatterns(LAVA.id);
    });
    await pause();
    expect(requests()).toHaveLength(2);
    expect(document.querySelector(".tm-fx-missing-pattern")).not.toBeNull();
    // A save does not take a drawing with a pattern that is gone: it waits for the new one.
    await save();
    expect(mocks.saveIconEditorPlist).not.toHaveBeenCalled();
    await answers[0]();
    await pause();
    expect(mocks.saveIconEditorPlist).toHaveBeenCalledTimes(1);
  });

  it("styles the sprite types that are on", async () => {
    await openWithStroke();
    await toggle("Primary");
    await toggle("Glow");
    await toggle("Secondary");
    await pause();
    expect(onStage(PRIMARY).png).toBe(bare(SPRITE));
    expect(onStage("player_01_2_001.png").png).toBe(styled(["WW"], 3));
    expect(onStage("player_01_glow_001.png").png).toBe(styled(["W", "W"], 3));
    expect(names((await save()).sprites)).toEqual([
      "player_01_2_001.png",
      "player_01_glow_001.png",
    ]);
  });

  it("asks for a sprite type when all of them are off, and shows the original icon", async () => {
    await openWithStroke();
    await toggle("Primary");
    const asked = requests().length;
    await pause();
    expect(requests()).toHaveLength(asked);
    expect(notice()).toBe("Every sprite type is off, so no effects are applied.");
    expect(checkbox(ON_ICON).disabled).toBe(true);
    expect(onStage(PRIMARY).png).toBe(bare(SPRITE));
    await save();
    expect(mocks.saveIconEditorPlist).not.toHaveBeenCalled();
  });

  it("says so when the icon has no sprite of the types that are on", async () => {
    await openWithStroke({ [PRIMARY]: { rows: SPRITE } });
    await toggle("Primary");
    await toggle("Glow");
    await pause();
    expect(notice()).toBe("This icon has no sprites of the types that are on.");
    expect(saveStatus()).toBe("Saved");
    await save();
    expect(mocks.saveIconEditorPlist).not.toHaveBeenCalled();
  });

  it("shows the effects on the thumbnail of a role, too", async () => {
    await openWithStroke();
    const thumbnail = document.querySelector<HTMLCanvasElement>(
      ".tm-icon-editor-role-card-primary canvas",
    )!;
    expect(toDataUrl(pixelsOf(thumbnail))).toBe(styled(SPRITE, 3));
  });

  it("leaves the sprites of other icons in the sheet alone", async () => {
    // Without a secondary of its own, the editor's Secondary role falls back to another frame.
    await openWithStroke({
      [PRIMARY]: { rows: SPRITE },
      "player_02_001.png": { rows: ["W#"] },
      "player_02_glow_001.png": { rows: ["W"] },
    });
    for (const name of ["Secondary", "Extra", "Glow"]) await toggle(name);
    await pause();
    expect(names(lastRequest().sprites)).toEqual([PRIMARY]);
    expect(names((await save()).sprites)).toEqual([PRIMARY]);
  });

  it("styles every part of a robot, and the capsule of a UFO as an extra sprite", async () => {
    await openWithStroke({
      "robot_05_01_001.png": { rows: ["W"] },
      "robot_05_01_extra_001.png": { rows: ["#"] },
      "robot_05_03_001.png": { rows: ["WW"] },
      "robot_05_03_glow_001.png": { rows: ["##"] },
    });
    expect(names((await save()).sprites)).toEqual([
      "robot_05_01_001.png",
      "robot_05_03_001.png",
    ]);

    await openSheet(
      { "bird_07_001.png": { rows: ["W"] }, "bird_07_3_001.png": { rows: ["#"] } },
      "/game/icons/bird_07-uhd.plist",
    );
    await toggle("Primary");
    await toggle("Extra and capsule");
    await pause();
    expect(names((await save()).sprites)).toEqual(["bird_07_3_001.png"]);
  });

  it("asks the engine at once, one question at a time, and ends on the style that is set", async () => {
    await openSheet(ICON);
    await click("Icon FX");
    held = true;
    await toggle("Switch Stroke on or off");
    expect(requests().map(({ options }) => strokeSize(options))).toEqual([3]);
    await setStrokeSize(4);
    await setStrokeSize(5);
    await pause(1000);
    expect(notice()).toBe("Applying the effects…");
    expect(requests().map(({ options }) => strokeSize(options))).toEqual([3]);

    // The stroke has been given another size since, which is another change. Its picture is not
    // shown any more. Once the page has painted, the question about the last change goes out.
    await answers[0]();
    expect(onStage(PRIMARY).png).toBe(bare(SPRITE));
    await pause();
    expect(requests().map(({ options }) => strokeSize(options))).toEqual([3, 5]);
    // This is more of the change of the size, as while a slider is dragged: it gets a picture on
    // the way and ends on the last one.
    await setStrokeSize(8);
    await answers[1]();
    expect(onStage(PRIMARY).png).toBe(styled(SPRITE, 5));
    await pause();
    await answers[2]();
    expect(onStage(PRIMARY).png).toBe(styled(SPRITE, 8));
    await pause(1000);
    expect(requests()).toHaveLength(3);
  });

  it("sends the sprites of the icon once, and after that only the style", async () => {
    const icon: Record<string, SheetFrame> = { "player_09_001.png": { rows: ["W##W"] } };
    await openWithStroke(icon);
    const sent = requestsWithSprites().length;
    expect(sent).toBeGreaterThan(0);
    for (const size of [4, 5, 6]) {
      await setStrokeSize(size);
      await pause();
      expect(onStage("player_09_001.png").png).toBe(styled(["W##W"], size));
    }
    expect(requestsWithSprites()).toHaveLength(sent);
    // The request names the sprites and has none of their pixels.
    expect(JSON.stringify(mocks.invoke.mock.lastCall)).not.toContain("data:image/png");

    // The engine lets go of the sprites. The editor sends them again and shows the same picture.
    kept.clear();
    await setStrokeSize(7);
    await pause();
    expect(requestsWithSprites()).toHaveLength(sent + 1);
    expect(onStage("player_09_001.png").png).toBe(styled(["W##W"], 7));
  });

  describe("saved styles", () => {
    /** A style as Menu Maker saved it. */
    const NEON = {
      format: "tm2-menu-fx-style",
      schema: 1,
      id: "neon-1",
      name: "Neon",
      style: {
        ...defaultMassFxOptions().style,
        effects: [{ ...defaultMassFxEffect("stroke"), size: 9 }],
      },
      createdAt: "",
      updatedAt: "",
    };
    beforeEach(() => {
      const others = mocks.invoke.getMockImplementation()!;
      mocks.invoke.mockImplementation((command: string, args: unknown) =>
        command === "menu_maker_styles_list" ? Promise.resolve([NEON]) : others(command, args ?? {}),
      );
    });

    it("puts the one that is chosen on the icon, as one step, and keeps it as the last style", async () => {
      await openWithStroke();
      await click("Saved Styles…");
      await pause();
      // The list alone changes nothing.
      expect(onStage(PRIMARY).png).toBe(styled(SPRITE, 3));
      await click("Apply");
      await pause();
      expect(onStage(PRIMARY).png).toBe(styled(SPRITE, 9));
      expect(keptSize()).toBe(9);
      expect(window.localStorage.getItem(MASS_FX_STORAGE_KEY)).toBeNull();

      await press(window, { key: "z", ctrlKey: true });
      await pause();
      expect(onStage(PRIMARY).png).toBe(styled(SPRITE, 3));
    });

    it("puts a style on the icon that was there already but switched off", async () => {
      await openWithStroke();
      await setStrokeSize(9);
      await pause();
      await toggle(ON_ICON);
      await pause();
      expect(onStage(PRIMARY).png).toBe(bare(SPRITE));
      await click("Saved Styles…");
      await pause();
      await click("Apply");
      await pause();
      expect(onStage(PRIMARY).png).toBe(styled(SPRITE, 9));
      expect(checkbox(ON_ICON).checked).toBe(true);
    });
  });

  it("remembers its style apart from the one of Mass FX", async () => {
    await openWithStroke();
    expect(window.localStorage.getItem(MASS_FX_STORAGE_KEY)).toBeNull();
    expect(JSON.parse(window.localStorage.getItem(ICON_FX_STORAGE_KEY)!)).toMatchObject({
      style: { effects: [{ type: "stroke", enabled: true }] },
    });
  });

  describe("undo and redo", () => {
    it("has one step for each change, back to the original icon and forward again", async () => {
      await openSheet(ICON);
      const original = onStage(PRIMARY);
      await click("Icon FX");
      await toggle("Switch Stroke on or off");
      await pause();
      await click("Increase Size by 1");
      await pause();
      await toggle("Secondary");
      await pause();

      await click("Undo");
      await pause();
      expect(onStage("player_01_2_001.png").png).toBe(drawing(["WW"]));
      expect(onStage(PRIMARY).png).toBe(styled(SPRITE, 4));
      await click("Undo");
      await pause();
      expect(onStage(PRIMARY).png).toBe(styled(SPRITE, 3));
      expect(sizeField().value).toBe("3");
      await click("Undo");
      expect(onStage(PRIMARY)).toEqual(original);
      expect(button("Undo").disabled).toBe(true);
      expect(saveStatus()).toBe("Saved");
      await save();
      expect(mocks.saveIconEditorPlist).not.toHaveBeenCalled();

      for (let step = 0; step < 3; step += 1) await click("Redo");
      await pause();
      expect(button("Redo").disabled).toBe(true);
      expect(onStage(PRIMARY).png).toBe(styled(SPRITE, 4));
      expect(names((await save()).sprites)).toEqual([PRIMARY, "player_01_2_001.png"]);
    });

    it("takes a slider that is dragged as one step, and a second drag as another", async () => {
      await openWithStroke();
      const drag = async (sizes: number[]): Promise<void> => {
        for (const size of sizes) {
          await setSlider(sizeSlider(), size);
          await pause();
        }
        await act(async () => {
          sizeSlider().dispatchEvent(new Event("pointerup", { bubbles: true }));
        });
      };
      await drag([4, 5, 6, 7]);
      await drag([8, 9]);
      expect(onStage(PRIMARY).png).toBe(styled(SPRITE, 9));
      await click("Undo");
      await pause();
      expect(onStage(PRIMARY).png).toBe(styled(SPRITE, 7));
      await click("Undo");
      await pause();
      expect(onStage(PRIMARY).png).toBe(styled(SPRITE, 3));

      // A drag that ends where it began changed nothing, so there is nothing to undo.
      await drag([5, 4, 3]);
      await click("Undo");
      await pause();
      expect(onStage(PRIMARY).png).toBe(bare(SPRITE));
    });

    it("steps through edits of the sprites and of the effects in the order they were made", async () => {
      await openSheet(ICON);
      const original = onStage(PRIMARY);
      await click("Increase sprite offset X by 1");
      const moved = onStage(PRIMARY);
      await click("Icon FX");
      await toggle("Switch Stroke on or off");
      await pause();
      await importPrimary();
      await pause();
      // The effects go on the sprite as it is now.
      expect(onStage(PRIMARY).png).toBe(styled(IMPORTED, 3));

      await click("Undo");
      await pause();
      expect(onStage(PRIMARY).png).toBe(styled(SPRITE, 3));
      await click("Undo");
      expect(onStage(PRIMARY)).toEqual(moved);
      await click("Undo");
      expect(onStage(PRIMARY)).toEqual(original);
      for (let step = 0; step < 3; step += 1) await click("Redo");
      await pause();
      expect(onStage(PRIMARY).png).toBe(styled(IMPORTED, 3));
    });

    it("does not decode the sprites again for a step that only changed the effects", async () => {
      await openSheet(ICON);
      await importPrimary();
      await click("Icon FX");
      await toggle("Switch Stroke on or off");
      await setStrokeSize(5);
      await pause();
      imageDecoding.hold = true;
      await click("Undo");
      await pause();
      // The picture with the effects, and not the imported sprite below it.
      expect(imageDecoding.waiting).toHaveLength(1);
      await act(async () => imageDecoding.release());
      expect(onStage(PRIMARY).png).toBe(styled(IMPORTED, 3));
    });

    it("does not bring an edit back when undo is faster than the decoding", async () => {
      await openSheet(ICON);
      imageDecoding.hold = true;
      await importPrimary();
      expect(imageDecoding.waiting).toHaveLength(1);
      await click("Undo");
      await act(async () => imageDecoding.release());
      expect(onStage(PRIMARY).png).toBe(bare(SPRITE));
    });

    it("answers the shortcuts in the controls and on the switch, too", async () => {
      await openWithStroke();
      await setStrokeSize(7);
      await pause();
      expect(keptSize()).toBe(7);
      await press(document.querySelector(".tm-fx-list")!, { key: "z" });
      expect(keptSize()).toBe(3);
      await press(document.querySelector(".tm-fx-list")!, { key: "Z", shiftKey: true });
      expect(keptSize()).toBe(7);
      // One key press is one step, though the editor has the same shortcuts.
      await press(checkbox(ON_ICON), { key: "z" });
      expect(keptSize()).toBe(3);
      await press(checkbox(ON_ICON), { key: "y" });
      expect(keptSize()).toBe(7);
      await press(window, { key: "z" });
      await pause();
      expect(onStage(PRIMARY).png).toBe(styled(SPRITE, 3));
    });

    it("keeps the extra sprite when the first edit of a sheet is undone", async () => {
      await openWithStroke();
      await click("Undo");
      expect(onStage("player_01_extra_001.png").png).toBe(drawing(["#"]));
      await click("Inspector");
      await click("Increase sprite offset X by 1");
      await save();
      // The names of the frames to delete from the sheet.
      expect(mocks.saveIconEditorPlist.mock.lastCall?.[2]).toEqual([]);
    });
  });

  describe("back to the original icon", () => {
    it("takes the effects off with the switch, keeps the style, and puts them back", async () => {
      await openSheet(ICON);
      const original = onStage(PRIMARY);
      await click("Icon FX");
      await toggle("Switch Stroke on or off");
      await setStrokeSize(6);
      await pause();
      await toggle(ON_ICON);
      expect(onStage(PRIMARY)).toEqual(original);
      expect(keptSize()).toBe(6);
      expect(saveStatus()).toBe("Saved");

      await toggle(ON_ICON);
      await pause();
      expect(onStage(PRIMARY).png).toBe(styled(SPRITE, 6));
      // Both are steps of their own.
      await click("Undo");
      expect(onStage(PRIMARY)).toEqual(original);
      await click("Undo");
      await pause();
      expect(onStage(PRIMARY).png).toBe(styled(SPRITE, 6));
    });

    it("takes the effects off with Reset style, as one step", async () => {
      await openSheet(ICON);
      const original = onStage(PRIMARY);
      await click("Icon FX");
      await toggle("Switch Stroke on or off");
      await pause();
      await click("Reset style");
      expect(onStage(PRIMARY)).toEqual(original);
      expect(notice()).toBe("Switch on an effect. It goes on this icon right away.");
      await click("Undo");
      await pause();
      expect(onStage(PRIMARY).png).toBe(styled(SPRITE, 3));
    });
  });

  describe("while the engine still draws", () => {
    /** Asks for a stroke of 6 px on an icon with one of 3 px, and leaves the answer waiting. */
    async function pendingChange(): Promise<void> {
      await openWithStroke();
      held = true;
      await setStrokeSize(6);
      await pause();
      expect(answers).toHaveLength(1);
      expect(onStage(PRIMARY).png).toBe(styled(SPRITE, 3));
    }

    it("puts the effects on the icon after Icon FX was left", async () => {
      await pendingChange();
      await click("Inspector");
      await answers[0]();
      expect(onStage(PRIMARY).png).toBe(styled(SPRITE, 6));
    });

    it("does not let an old answer undo an undo", async () => {
      await pendingChange();
      await click("Undo");
      await answers[0]();
      expect(onStage(PRIMARY).png).toBe(styled(SPRITE, 3));
      await pause();
      await answers[1]();
      expect(onStage(PRIMARY).png).toBe(styled(SPRITE, 3));
      expect(strokeSize(lastRequest().options)).toBe(3);

      // Nor a redo.
      await click("Redo");
      await pause();
      await click("Undo");
      await click("Redo");
      await answers[2]();
      await pause();
      for (const answer of answers.slice(3)) await answer();
      expect(onStage(PRIMARY).png).toBe(styled(SPRITE, 6));
    });

    it("does not let an old answer bring the effects back after a reset", async () => {
      await pendingChange();
      await click("Reset style");
      expect(onStage(PRIMARY).png).toBe(bare(SPRITE));
      await answers[0]();
      await pause(1000);
      expect(onStage(PRIMARY).png).toBe(bare(SPRITE));
      expect(saveStatus()).toBe("Saved");
    });

    it("does not let an old answer bring the effects back after they were switched off", async () => {
      await pendingChange();
      await toggle(ON_ICON);
      await answers[0]();
      await pause(1000);
      expect(onStage(PRIMARY).png).toBe(bare(SPRITE));
    });

    it("does not show an old answer in place of a newer change", async () => {
      await pendingChange();
      // Another control, so this is another change and not more of the first.
      await toggle("Secondary");
      await answers[0]();
      expect(onStage(PRIMARY).png).toBe(styled(SPRITE, 3));
      expect(onStage("player_01_2_001.png").png).toBe(drawing(["WW"]));
      await pause();
      await answers[1]();
      expect(onStage(PRIMARY).png).toBe(styled(SPRITE, 6));
      expect(onStage("player_01_2_001.png").png).toBe(styled(["WW"], 6));
    });

    it("does not put the effects on an icon that was opened in the meantime", async () => {
      await pendingChange();
      // The same frame name in another file.
      await openSheet({ [PRIMARY]: { rows: ["W#W"] } }, OTHER_PLIST);
      expect(onStage(PRIMARY).png).toBe(drawing(["W#W"]));
      await answers[0]();
      await pause(1000);
      expect(onStage(PRIMARY).png).toBe(drawing(["W#W"]));
      expect(button("Undo").disabled).toBe(true);
      expect(saveStatus()).toBe("Saved");
      await save();
      expect(mocks.saveIconEditorPlist).not.toHaveBeenCalled();
    });

    it("does not put the effects of a sprite on the one that took its place", async () => {
      await pendingChange();
      await importPrimary();
      expect(onStage(PRIMARY).png).toBe(drawing(IMPORTED));
      await answers[0]();
      expect(onStage(PRIMARY).png).toBe(drawing(IMPORTED));
      await pause();
      await answers[1]();
      expect(onStage(PRIMARY).png).toBe(styled(IMPORTED, 6));
    });

    it("saves the change that is on its way, and not the picture before it", async () => {
      await pendingChange();
      await save();
      expect(mocks.saveIconEditorPlist).not.toHaveBeenCalled();
      expect(saveStatus()).toBe("Saving…");
      await answers[0]();
      await pause();
      expect(mocks.saveIconEditorPlist).toHaveBeenCalledTimes(1);
      expect(disk[PLIST][PRIMARY].png).toBe(styled(SPRITE, 6));
      expect(saveStatus()).toBe("Saved");
    });

    it("finishes a save when the editor is left before the effects are drawn", async () => {
      await pendingChange();
      await press(window, { key: "s" });
      await act(async () => root.unmount());
      await pause();
      for (const answer of answers) await answer();
      expect(disk[PLIST][PRIMARY].png).toBe(styled(SPRITE, 6));
      await render("desktop");
    });

    it("exports the change that is on its way", async () => {
      await pendingChange();
      vi.spyOn(HTMLElement.prototype, "offsetParent", "get").mockReturnValue(document.body);
      let exported = "";
      mocks.html2canvas.mockImplementation(async () => {
        exported = onStage(PRIMARY).png;
        throw new Error("enough");
      });
      await click("Download PNG");
      await pause();
      expect(mocks.html2canvas).not.toHaveBeenCalled();
      await answers[0]();
      await pause();
      expect(exported).toBe(styled(SPRITE, 6));
    });
  });

  describe("saving", () => {
    it("writes what the stage shows, in the same place, and the engine's own picture", async () => {
      await openWithStroke();
      const shown = onStage(PRIMARY);
      const asked = requests().length;
      expect(await save()).toEqual({
        offsets: [],
        sprites: [
          {
            name: PRIMARY,
            pngDataUrl: styled(SPRITE, 3),
            spriteSize: { width: 6, height: 7 },
            spriteSourceSize: { width: 6, height: 7 },
            spriteOffset: { x: 2, y: -2.5 },
            textureRotated: true,
            isNewFrame: false,
          },
        ],
      });
      expect(mocks.saveIconEditorPlist.mock.lastCall?.[0]).toBe(PLIST);
      expect(mocks.saveIconEditorPlist.mock.lastCall?.[2]).toEqual([]);
      // What the stage shows is what gets saved: the engine does not draw it a second time.
      expect(requests()).toHaveLength(asked);
      expect(onStage(PRIMARY).png).toBe(shown.png);
      expect(notice()).toBe("The effects are on this icon and saved.");
      expect(saveStatus()).toBe("Saved");
      expect(button("Undo").disabled).toBe(true);
    });

    it("keeps a sprite where the user has moved it", async () => {
      await openSheet(ICON);
      await click("Increase sprite offset X by 1");
      await click("Icon FX");
      await toggle("Switch Stroke on or off");
      await pause();

      // 2 in the sheet, 1 less for the empty edges at the right, 1 more by hand. The styled picture
      // has no empty edges, so this is also where the sheet will have it.
      const { offsets, sprites } = await save();
      expect(offsets).toEqual([{ name: PRIMARY, spriteOffset: { x: 3, y: -2.5 } }]);
      expect(sprites[0].spriteOffset).toEqual({ x: 2, y: -2.5 });
    });

    it("goes on from the original icon after a save, so a second save has the effects once", async () => {
      await openWithStroke();
      await save();
      expect(disk[PLIST][PRIMARY]).toMatchObject({ png: styled(SPRITE, 3), offset: { x: 2, y: -2.5 } });

      await setStrokeSize(8);
      await pause();
      expect(lastRequest().sprites.find(({ name }) => name === PRIMARY)?.pngDataUrl).toBe(
        drawing(SPRITE),
      );
      expect(onStage(PRIMARY).png).toBe(styled(SPRITE, 8));
      expect(saveStatus()).toBe("Unsaved");
      await save();
      expect(disk[PLIST][PRIMARY]).toMatchObject({ png: styled(SPRITE, 8), offset: { x: 2, y: -2.5 } });

      // The way back to the original icon is still there, and undo goes back to what was saved.
      await toggle(ON_ICON);
      expect(onStage(PRIMARY).png).toBe(bare(SPRITE));
      expect(saveStatus()).toBe("Unsaved");
      await click("Undo");
      await pause();
      expect(saveStatus()).toBe("Saved");
      await toggle(ON_ICON);
      await save();
      expect(disk[PLIST][PRIMARY]).toEqual(packed(drawing(SPRITE), { x: 2, y: -1.5 }));
      expect(saveStatus()).toBe("Saved");
    });

    it("writes only the new place of a sprite that is moved after a save", async () => {
      await openWithStroke();
      await save();
      await click("Inspector");
      await click("Increase sprite offset X by 1");
      expect(saveStatus()).toBe("Unsaved");
      const { offsets, sprites } = await save();
      expect(offsets).toEqual([{ name: PRIMARY, spriteOffset: { x: 3, y: -2.5 } }]);
      expect(sprites).toEqual([]);
      expect(disk[PLIST][PRIMARY].png).toBe(styled(SPRITE, 3));
      // And the original is under the new place.
      await click("Icon FX");
      await toggle(ON_ICON);
      await save();
      expect(disk[PLIST][PRIMARY]).toEqual(packed(drawing(SPRITE), { x: 3, y: -1.5 }));
    });

    it("keeps a change that is made while the sheet is written, as an unsaved one", async () => {
      await openWithStroke();
      let finish = (): void => undefined;
      mocks.saveIconEditorPlist.mockImplementation(
        (path: string, ...changes: SheetChanges) =>
          new Promise<void>((resolve) => {
            finish = () => {
              disk[path] = changed(disk[path], changes);
              resolve();
            };
          }),
      );
      await save();
      await setStrokeSize(9);
      await pause();
      await act(async () => {
        finish();
        await settle();
      });
      await pause();
      expect(disk[PLIST][PRIMARY].png).toBe(styled(SPRITE, 3));
      expect(onStage(PRIMARY).png).toBe(styled(SPRITE, 9));
      expect(saveStatus()).toBe("Unsaved");
      await click("Undo");
      await pause();
      expect(onStage(PRIMARY).png).toBe(styled(SPRITE, 3));
      expect(saveStatus()).toBe("Saved");
    });

    it("writes nothing and says why when the engine refuses the style", async () => {
      await openSheet(ICON);
      await click("Icon FX");
      held = true;
      await toggle("Switch Stroke on or off");
      await pause();
      await answers[0]("The style needs too much memory for this sheet.");
      expect(notice()).toBe("The style needs too much memory for this sheet.");
      expect(onStage(PRIMARY).png).toBe(bare(SPRITE));

      await save();
      await answers[1]("The style needs too much memory for this sheet.");
      await pause();
      expect(mocks.saveIconEditorPlist).not.toHaveBeenCalled();
      expect(toolbarError()).toContain("The style needs too much memory for this sheet.");
      expect(saveStatus()).toBe("Unsaved");
      // The next change of the style starts over.
      held = false;
      await setStrokeSize(2);
      await pause();
      expect(notice()).toBe("The effects are on this icon. Save it to keep them.");
      await save();
      expect(disk[PLIST][PRIMARY].png).toBe(styled(SPRITE, 2));
    });

    it("saves a sheet whose styled extra sprite was removed after an earlier save", async () => {
      await openWithStroke();
      await toggle("Extra");
      await pause();
      await save();
      expect(disk[PLIST]["player_01_extra_001.png"].png).toBe(styled(["#"], 3));
      await click("Remove");
      await setStrokeSize(5);
      await pause();
      await save();
      expect(toolbarError()).toBe("");
      expect(Object.keys(disk[PLIST])).not.toContain("player_01_extra_001.png");
      expect(disk[PLIST][PRIMARY].png).toBe(styled(SPRITE, 5));
    });

    it("saves a copy with the effects, and goes on in it from the original icon", async () => {
      await openWithStroke();
      mocks.pickUserSaveFile.mockResolvedValue({ path: OTHER_PLIST, needsCommit: false });
      await click("Save copy");
      await pause();
      expect(disk[PLIST][PRIMARY].png).toBe(drawing(SPRITE));
      expect(disk[OTHER_PLIST][PRIMARY].png).toBe(styled(SPRITE, 3));
      expect(onStage(PRIMARY).png).toBe(styled(SPRITE, 3));
      await setStrokeSize(7);
      await pause();
      expect(onStage(PRIMARY).png).toBe(styled(SPRITE, 7));
      await save();
      expect(disk[OTHER_PLIST][PRIMARY].png).toBe(styled(SPRITE, 7));
    });

    it("goes back to the saved effects when the sheet is reloaded", async () => {
      await openWithStroke();
      await save();
      await setStrokeSize(9);
      await pause();
      await click("Reload sheet");
      await pause();
      expect(onStage(PRIMARY).png).toBe(styled(SPRITE, 3));
      expect(sizeField().value).toBe("3");
      expect(saveStatus()).toBe("Saved");
      await setStrokeSize(4);
      await pause();
      expect(onStage(PRIMARY).png).toBe(styled(SPRITE, 4));

      // Another program has drawn the sprite anew: that is the original now.
      disk[PLIST][PRIMARY] = packed(drawing(["##"]), { x: 0, y: 0 });
      await click("Reload sheet");
      await pause();
      expect(onStage(PRIMARY).png).toBe(drawing(["##"]));
      await setStrokeSize(5);
      await pause();
      expect(onStage(PRIMARY).png).toBe(styled(["##"], 5));
    });

    it("goes on from the original icon after the sheet was renamed", async () => {
      await openWithStroke();
      await save();
      await setStrokeSize(6);
      await pause();
      await renameTo("player_05-uhd");
      await pause();
      const renamed = "player_05_001.png";
      // The change that was not saved stays one.
      expect(onStage(renamed).png).toBe(styled(SPRITE, 6));
      expect(saveStatus()).toBe("Unsaved");
      await save();
      expect(disk["/game/icons/player_05-uhd.plist"][renamed].png).toBe(styled(SPRITE, 6));
      await toggle(ON_ICON);
      expect(onStage(renamed).png).toBe(bare(SPRITE));
    });

    it("keeps moves for the next session where the file has the sprite", async () => {
      await openWithStroke();
      await save();
      await click("Inspector");
      await click("Increase sprite offset Y by 1");
      // One row more at the top and three at the bottom: in the file the sprite is lower by 1 than
      // it is without the effects, and the next session does not know those.
      await act(async () => root.unmount());
      await render("desktop");
      await click("Open sheet");
      const { offsets, sprites } = await save();
      expect(offsets).toEqual([{ name: PRIMARY, spriteOffset: { x: 2, y: -1.5 } }]);
      expect(sprites).toEqual([]);
    });

    it("leaves no steps that undo nothing for the next session", async () => {
      await openWithStroke();
      await setStrokeSize(5);
      await click("Inspector");
      await click("Increase sprite offset X by 1");
      await act(async () => root.unmount());
      await render("desktop");
      await click("Open sheet");
      // The effects were not saved, and the move is kept as it always was.
      await pause();
      expect(onStage(PRIMARY).png).toBe(bare(SPRITE));
      await click("Undo");
      expect(button("Undo").disabled).toBe(true);
      expect(saveStatus()).toBe("Saved");
    });
  });

  describe("with Glow Maker", () => {
    /** The size of the icon each generated glow went around. */
    const glowSources = (): string[] =>
      mocks.generateIconGlowFromPng.mock.calls.map(([png]) => {
        const { width, height } = bitmapOf(png as string);
        return `${width}x${height}`;
      });

    beforeEach(async () => {
      mocks.generateIconGlowFromPng.mockResolvedValue({ dataUrl: drawing(["WWWW"]) });
      vi.spyOn(HTMLImageElement.prototype, "naturalWidth", "get").mockReturnValue(4);
      await openSheet({ [PRIMARY]: { rows: SPRITE }, "player_01_glow_001.png": { rows: ["W", "W"] } });
      await click("Glow");
      await toggleGeneratedGlow();
      // Glow Maker waits for a pause of its own before it draws.
      await pause(230);
      await click("Icon FX");
      await toggle("Switch Stroke on or off");
    });

    it("leaves the generated glow without effects and says so", async () => {
      await toggle("Glow");
      await pause();
      expect(names(lastRequest().sprites)).not.toContain("player_01_glow_001.png");
      expect(notice()).toContain("The generated glow gets no effects.");
    });

    it("draws the glow around the icon with its effects, and a save waits for it", async () => {
      expect(glowSources()).toEqual(["2x2"]);
      mocks.saveIconEditorPlist.mockClear();
      await press(window, { key: "s" });
      await pause();
      // The effects are there, the glow around them is not.
      expect(mocks.saveIconEditorPlist).not.toHaveBeenCalled();
      await pause(230);
      expect(glowSources()).toEqual(["2x2", "6x7"]);
      expect(mocks.saveIconEditorPlist).toHaveBeenCalledTimes(1);

      // Without the effects, it goes around the original icon again.
      await toggle(ON_ICON);
      await pause(230);
      expect(glowSources().slice(-1)[0]).toBe("2x2");
    });
  });
});

/** Switches on "Generate glow from this component" of the Glow page. */
async function toggleGeneratedGlow(): Promise<void> {
  const input = document.querySelector<HTMLInputElement>(
    '.tm-icon-editor-plist-overlay [class*="generated-glow"] input[type="checkbox"]',
  );
  if (!input) throw new Error("missing the generated glow switch");
  await act(async () => input.click());
}

describe("Icon FX on Android", () => {
  beforeEach(() => render("mobile"));

  it("opens in a sheet of its own with the switch below the controls", async () => {
    await click("Export");
    await openSheet(ICON);
    await click("Icon FX");
    const sheet = document.querySelector(".tm-icon-editor-sheet-fx")!;
    expect(sheet.querySelector(".tm-m-sheet-body .tm-icon-fx")).not.toBeNull();
    expect(sheet.querySelector(".tm-m-sheet-footer .tm-icon-fx-status")).not.toBeNull();

    await toggle("Switch Stroke on or off");
    await pause();
    expect(onStage(PRIMARY).png).toBe(styled(SPRITE, 3));
    // Closing the sheet leaves the effects on the icon, also those that are still on their way.
    held = true;
    await setStrokeSize(6);
    await act(async () => document.querySelector<HTMLElement>(".tm-icon-editor-sheet-fx .tm-m-sheet-back")!.click());
    await pause();
    await answers[0]();
    expect(onStage(PRIMARY).png).toBe(styled(SPRITE, 6));
  });

  it("closes the saved styles with Escape, and not the sheet below them", async () => {
    await click("Export");
    await openSheet(ICON);
    await click("Icon FX");
    await click("Saved Styles…");
    await pause();
    const styles = (): Element | null => document.querySelector('[data-menu-maker-dialog="styles"]');
    await press(styles()!, { key: "Escape" });
    await pause();
    expect(styles()).toBeNull();
    expect(document.querySelector(".tm-icon-editor-sheet-fx.is-open")).not.toBeNull();
  });
});
