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
import type { IconEditorFrameTextureUpdate } from "../../services/tauriIconEditor";
import { IconEditorToolPanel } from "./IconEditorToolPanel";
import {
  bitmapOf,
  button,
  click,
  drawing,
  imageDecoding,
  pixelsOf,
  settle,
  sheetOf,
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
  generateIconGlowFromPng: vi.fn(),
}));

vi.mock("html2canvas", () => ({ default: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.invoke }));
vi.mock("../../services/tauriPicker", () => ({
  pickUserFile: mocks.pickUserFile,
  pickUserSaveFile: vi.fn(),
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
}));

const PLIST = "/game/icons/player_01-uhd.plist";
/** Three empty edges, so that the offset the stage shows is not the one in the plist. */
const SPRITE = ["#W..", "W#..", "...."];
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

/** Lets the answers that are ready reach the editor. The preview itself waits for no time. */
async function pause(ms = 30): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

async function openSheet(frames: Record<string, SheetFrame>, plistPath = PLIST): Promise<void> {
  const { info, extracted } = sheetOf(plistPath, frames);
  mocks.pickUserFile.mockResolvedValue(plistPath);
  mocks.getIconEditorSheetInfo.mockResolvedValue(info);
  mocks.extractIconEditorFrames.mockResolvedValue(extracted);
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

/** Types into the Size of the open Stroke page. */
async function setStrokeSize(size: number): Promise<void> {
  const input = sizeField();
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  await act(async () => {
    setValue?.call(input, String(size));
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

/** Opens a sheet, then Icon FX with a stroke of 3 px, and waits for the preview. */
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
  const call = mocks.saveIconEditorPlist.mock.lastCall;
  return { offsets: call?.[1] ?? [], sprites: call?.[3] ?? [] };
}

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
  Object.values(mocks).forEach((mock) => mock.mockReset());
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

    // Nothing to draw yet, so the engine is not asked and there is nothing to apply.
    await pause();
    expect(requests()).toEqual([]);
    expect(notice()).toBe("Switch on an effect to see it on this icon.");
    expect(button("Apply to icon").disabled).toBe(true);
  });

  it("shows the effects on the icon and changes nothing until they are applied", async () => {
    await openSheet(ICON);
    const before = Object.keys(ICON).map(onStage);
    await click("Icon FX");
    await toggle("Switch Stroke on or off");
    await pause();

    // The engine gets the sprites as they are in the sheet and clears loose pixels itself.
    expect(lastRequest()).not.toHaveProperty("sheet");
    expect(Object.fromEntries(lastRequest().sprites.map((sprite) => [sprite.name, sprite.pngDataUrl]))).toEqual(
      Object.fromEntries(Object.entries(ICON).map(([name, { rows }]) => [name, drawing(rows)])),
    );
    expect(onStage("player_01_001.png").png).toBe(styled(SPRITE, 3));
    expect(Object.keys(ICON).slice(1).map(onStage).map(({ png }) => png)).toEqual(
      before.slice(1).map(({ png }) => png),
    );
    expect(notice()).toBe("This is a preview. Apply it to keep the effects.");

    await save();
    expect(mocks.saveIconEditorPlist).not.toHaveBeenCalled();
    expect(button("Undo").disabled).toBe(true);

    await click("Inspector");
    expect(Object.keys(ICON).map(onStage)).toEqual(before);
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
    expect(onStage("player_01_001.png").png).toBe(styled(SPRITE, 9));
    const range = sizeField().closest(".tm-fx-sld")!.querySelector('input[type="range"]')!;
    await act(async () => {
      range.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    });
    await pause();
    expect(strokeSize(lastRequest().options)).toBe(3);
    expect(onStage("player_01_001.png").png).toBe(styled(SPRITE, 3));
  });

  it("draws every step of the buttons beside a slider", async () => {
    await openWithStroke();
    await click("Increase Size by 1");
    await pause();
    expect(onStage("player_01_001.png").png).toBe(styled(SPRITE, 4));
    await click("Decrease Size by 1");
    await click("Decrease Size by 1");
    await pause();
    expect(onStage("player_01_001.png").png).toBe(styled(SPRITE, 2));
  });

  it("draws the icon again when a pattern of the style is removed, also for Apply", async () => {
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
    // Apply does not take a drawing with a pattern that is gone: it asks the engine again.
    await act(async () => button("Apply to icon").click());
    expect(requests()).toHaveLength(3);
    for (const answer of answers) await answer();
    expect(notice()).toBe("Effects applied. Save the icon to keep them.");
  });

  it("styles the sprite types that are on", async () => {
    await openWithStroke();
    await toggle("Primary");
    await toggle("Glow");
    await toggle("Secondary");
    await pause();
    expect(onStage("player_01_001.png").png).toBe(drawing(["#W", "W#"]));
    expect(onStage("player_01_2_001.png").png).toBe(styled(["WW"], 3));
    expect(onStage("player_01_glow_001.png").png).toBe(styled(["W", "W"], 3));

    await click("Apply to icon");
    expect(names((await save()).sprites)).toEqual([
      "player_01_2_001.png",
      "player_01_glow_001.png",
    ]);
  });

  it("asks for a sprite type when all of them are off", async () => {
    await openWithStroke();
    await toggle("Primary");
    const asked = requests().length;
    await pause();
    expect(requests()).toHaveLength(asked);
    expect(notice()).toBe("Every sprite type is off, so no effects are applied.");
    expect(button("Apply to icon").disabled).toBe(true);
    expect(onStage("player_01_001.png").png).toBe(drawing(["#W", "W#"]));
  });

  it("says so when the icon has no sprite of the types that are on", async () => {
    await openWithStroke({ "player_01_001.png": { rows: SPRITE } });
    await toggle("Primary");
    await toggle("Glow");
    await pause();
    expect(notice()).toBe("This icon has no sprites of the types that are on.");
    await click("Apply to icon");
    expect(notice()).toBe("This icon has no sprites of the types that are on.");
    expect(button("Undo").disabled).toBe(true);
  });

  it("applies what the preview shows, in the same place, and saves the engine's own picture", async () => {
    await openWithStroke();
    const preview = onStage("player_01_001.png");
    const asked = requests().length;
    await click("Apply to icon");
    expect(onStage("player_01_001.png")).toEqual(preview);
    expect(notice()).toBe("Effects applied. Save the icon to keep them.");
    // What the preview shows is what gets applied: the engine does not draw it a second time.
    expect(requests()).toHaveLength(asked);
    // The preview must not draw the effects a second time.
    await pause();
    expect(onStage("player_01_001.png")).toEqual(preview);

    expect(await save()).toEqual({
      offsets: [],
      sprites: [
        {
          name: "player_01_001.png",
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
  });

  it("can be undone and redone as one step", async () => {
    await openSheet(ICON);
    const before = onStage("player_01_001.png");
    await click("Icon FX");
    await toggle("Switch Stroke on or off");
    await toggle("Secondary");
    await pause();
    await click("Apply to icon");
    const applied = onStage("player_01_001.png");
    expect(applied.png).not.toBe(before.png);

    // The preview stays away, or it would look as if nothing had been undone.
    await click("Undo");
    await pause();
    expect(onStage("player_01_001.png")).toEqual(before);
    expect(checkbox("Show preview").checked).toBe(false);
    expect(button("Undo").disabled).toBe(true);
    await save();
    expect(mocks.saveIconEditorPlist).not.toHaveBeenCalled();

    await click("Redo");
    expect(onStage("player_01_001.png")).toEqual(applied);
    expect(names((await save()).sprites)).toEqual(["player_01_001.png", "player_01_2_001.png"]);
  });

  it("keeps the extra sprite when the first edit of a sheet is undone", async () => {
    await openWithStroke();
    await click("Apply to icon");
    await click("Undo");
    expect(onStage("player_01_extra_001.png").png).toBe(drawing(["#"]));
    await click("Increase sprite offset X by 1");
    await save();
    // The names of the frames to delete from the sheet.
    expect(mocks.saveIconEditorPlist.mock.lastCall?.[2]).toEqual([]);
  });

  it("does not bring the effects back when undo is faster than the decoding", async () => {
    await openWithStroke();
    const before = drawing(["#W", "W#"]);
    imageDecoding.hold = true;
    await act(async () => button("Apply to icon").click());
    // Apply takes the drawing of the preview, so only the snapshot it committed is decoded.
    expect(imageDecoding.waiting).toHaveLength(1);
    await click("Undo");
    await act(async () => imageDecoding.release());
    expect(onStage("player_01_001.png").png).toBe(before);
  });

  it("draws the effects on top of the ones that were applied only when asked to", async () => {
    await openWithStroke();
    await click("Apply to icon");
    expect(button("Apply to icon").disabled).toBe(true);
    expect(checkbox("Show preview").checked).toBe(false);

    await toggle("Show preview");
    await pause();
    const once = styled(SPRITE, 3);
    expect(lastRequest().sprites[0]).toEqual({ name: "player_01_001.png", pngDataUrl: once });
    expect(button("Apply to icon").disabled).toBe(false);

    // Changing the style is asking, too.
    await click("Apply to icon");
    await setStrokeSize(9);
    await pause();
    expect(checkbox("Show preview").checked).toBe(true);
    expect(strokeSize(lastRequest().options)).toBe(9);
  });

  it("applies without a preview", async () => {
    await openWithStroke();
    await toggle("Show preview");
    expect(onStage("player_01_001.png").png).toBe(drawing(["#W", "W#"]));
    expect(notice()).toBe("The preview is off. You can still apply the effects.");
    await click("Apply to icon");
    expect((await save()).sprites.map(({ pngDataUrl }) => pngDataUrl)).toEqual([styled(SPRITE, 3)]);
  });

  it("keeps a sprite where the user has moved it", async () => {
    await openSheet(ICON);
    await click("Increase sprite offset X by 1");
    await click("Icon FX");
    await toggle("Switch Stroke on or off");
    await pause();
    const preview = onStage("player_01_001.png");
    await click("Apply to icon");
    expect(onStage("player_01_001.png")).toEqual(preview);

    // 2 in the sheet, 1 less for the empty edges at the right, 1 more by hand. The styled picture
    // has no empty edges, so this is also where the sheet will have it.
    const { offsets, sprites } = await save();
    expect(offsets).toEqual([{ name: "player_01_001.png", spriteOffset: { x: 3, y: -2.5 } }]);
    expect(sprites[0].spriteOffset).toEqual({ x: 2, y: -2.5 });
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
    expect(requests().map(({ options }) => strokeSize(options))).toEqual([3]);

    // The answer is shown, and once the page has painted it the next question goes out. That
    // one is about the last change.
    await answers[0]();
    expect(onStage("player_01_001.png").png).toBe(styled(SPRITE, 3));
    expect(requests().map(({ options }) => strokeSize(options))).toEqual([3]);
    await pause();
    expect(requests().map(({ options }) => strokeSize(options))).toEqual([3, 5]);
    await setStrokeSize(8);
    await answers[1]();
    expect(onStage("player_01_001.png").png).toBe(styled(SPRITE, 5));
    await pause();
    await answers[2]();
    expect(onStage("player_01_001.png").png).toBe(styled(SPRITE, 8));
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

  it("draws the style that is set when Apply comes before the preview has caught up", async () => {
    await openWithStroke();
    held = true;
    await setStrokeSize(6);
    // The stage still shows the stroke of 3 px. That is not what Apply may take.
    expect(onStage("player_01_001.png").png).toBe(styled(SPRITE, 3));
    await act(async () => button("Apply to icon").click());
    expect(requests().map(({ options }) => strokeSize(options))).toEqual([3, 6, 6]);
    await answers[1]();
    await answers[0]();
    expect(notice()).toBe("Effects applied. Save the icon to keep them.");
    expect((await save()).sprites.map(({ pngDataUrl }) => pngDataUrl)).toEqual([styled(SPRITE, 6)]);
  });

  it("never shows the effects of one icon on another", async () => {
    const other: Record<string, SheetFrame> = { "player_01_001.png": { rows: ["W#W"] } };
    await openWithStroke();
    held = true;
    await setStrokeSize(6);
    await pause();
    // The same frame name in another file, opened while the engine draws the first icon.
    await openSheet(other, "/game/icons/player_02-uhd.plist");
    expect(onStage("player_01_001.png").png).toBe(drawing(["W#W"]));
    expect(lastRequest()).not.toHaveProperty("sheet");
    await answers[0]();
    expect(onStage("player_01_001.png").png).toBe(drawing(["W#W"]));

    // The new icon was asked about once the engine was done with the old one.
    await pause();
    expect(lastRequest().sprites.map(({ pngDataUrl }) => pngDataUrl)).toEqual([drawing(["W#W"])]);
    await answers[1]();
    expect(onStage("player_01_001.png").png).toBe(styled(["W#W"], 6));
  });

  it("does not put the effects on an icon that was opened in the meantime", async () => {
    await openWithStroke();
    // Without a preview there is no drawing to take, so Apply asks the engine.
    await toggle("Show preview");
    held = true;
    await click("Apply to icon");
    expect(button("Applying…").disabled).toBe(true);
    await openSheet({ "player_01_001.png": { rows: ["W#W"] } }, "/game/icons/player_02-uhd.plist");
    await answers[0]();
    expect(notice()).toBe("The icon changed before the effects were ready. Apply them again.");
    expect(button("Undo").disabled).toBe(true);
    await save();
    expect(mocks.saveIconEditorPlist).not.toHaveBeenCalled();
  });

  it("shows the preview of the next icon after effects were applied to the last one", async () => {
    await openWithStroke();
    await click("Apply to icon");
    await openSheet({ "player_01_001.png": { rows: ["W#W"] } }, "/game/icons/player_02-uhd.plist");
    await pause();
    expect(onStage("player_01_001.png").png).toBe(styled(["W#W"], 3));
  });

  it("does not draw the effects again on the icon it has just saved", async () => {
    await openWithStroke();
    await click("Apply to icon");
    const { info, extracted } = sheetOf(PLIST, { "player_01_001.png": { rows: ["####"] } });
    mocks.getIconEditorSheetInfo.mockResolvedValue(info);
    mocks.extractIconEditorFrames.mockResolvedValue(extracted);
    await save();
    await pause();
    expect(onStage("player_01_001.png").png).toBe(drawing(["####"]));
  });

  it("leaves the sprites of other icons in the sheet alone", async () => {
    // Without a secondary of its own, the editor's Secondary role falls back to another frame.
    await openWithStroke({
      "player_01_001.png": { rows: SPRITE },
      "player_02_001.png": { rows: ["W#"] },
      "player_02_glow_001.png": { rows: ["W"] },
    });
    for (const name of ["Secondary", "Extra", "Glow"]) await toggle(name);
    await pause();
    expect(names(lastRequest().sprites)).toEqual(["player_01_001.png"]);
    await click("Apply to icon");
    expect(names((await save()).sprites)).toEqual(["player_01_001.png"]);
  });

  it("styles every part of a robot, and the capsule of a UFO as an extra sprite", async () => {
    await openWithStroke({
      "robot_05_01_001.png": { rows: ["W"] },
      "robot_05_01_extra_001.png": { rows: ["#"] },
      "robot_05_03_001.png": { rows: ["WW"] },
      "robot_05_03_glow_001.png": { rows: ["##"] },
    });
    await click("Apply to icon");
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
    await click("Apply to icon");
    expect(names((await save()).sprites)).toEqual(["bird_07_3_001.png"]);
  });

  it("leaves a generated glow to Glow Maker and says so", async () => {
    mocks.generateIconGlowFromPng.mockResolvedValue({ dataUrl: drawing(["WWWW"]) });
    vi.spyOn(HTMLImageElement.prototype, "naturalWidth", "get").mockReturnValue(4);
    await openSheet(ICON);
    await click("Glow");
    await toggleGeneratedGlow();
    // Glow Maker waits for a pause of its own before it draws.
    await pause(230);
    await click("Icon FX");
    await toggle("Switch Stroke on or off");
    await toggle("Glow");
    await pause();
    expect(names(lastRequest().sprites)).not.toContain("player_01_glow_001.png");
    expect(notice()).toContain("The generated glow gets no effects.");
  });

  it("shows what the engine says when it refuses, and applies nothing", async () => {
    await openSheet(ICON);
    await click("Icon FX");
    held = true;
    await toggle("Switch Stroke on or off");
    await pause();
    await answers[0]("The style needs too much memory for this sheet.");
    expect(notice()).toBe("The style needs too much memory for this sheet.");
    await act(async () => button("Apply to icon").click());
    await answers[1]("The style needs too much memory for this sheet.");
    expect(notice()).toBe("The style needs too much memory for this sheet.");
    expect(button("Undo").disabled).toBe(true);
    // The next change of the style starts over.
    held = false;
    await setStrokeSize(2);
    await pause();
    expect(notice()).toBe("This is a preview. Apply it to keep the effects.");
  });

  it("undoes the style inside the style controls and the icon everywhere else", async () => {
    await openWithStroke();
    await setStrokeSize(7);
    await pause();
    await click("Apply to icon");
    const applied = onStage("player_01_001.png");
    const size = (): number =>
      strokeSize(JSON.parse(window.localStorage.getItem(ICON_FX_STORAGE_KEY)!) as MassFxOptions);
    expect(size()).toBe(7);

    await press(document.querySelector(".tm-fx-list")!, { key: "z" });
    expect(size()).toBe(3);
    await toggle("Show preview");
    expect(onStage("player_01_001.png")).toEqual(applied);
    await press(document.querySelector(".tm-fx-list")!, { key: "Z", shiftKey: true });
    expect(size()).toBe(7);

    await press(button("Apply to icon"), { key: "z" });
    expect(size()).toBe(7);
    expect(onStage("player_01_001.png").png).toBe(drawing(["#W", "W#"]));
  });

  it("remembers its style apart from the one of Mass FX", async () => {
    await openWithStroke();
    expect(window.localStorage.getItem(MASS_FX_STORAGE_KEY)).toBeNull();
    expect(JSON.parse(window.localStorage.getItem(ICON_FX_STORAGE_KEY)!)).toMatchObject({
      style: { effects: [{ type: "stroke", enabled: true }] },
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

  it("opens in a sheet of its own with Apply below the controls", async () => {
    await click("Export");
    await openSheet(ICON);
    await click("Icon FX");
    const sheet = document.querySelector(".tm-icon-editor-sheet-fx")!;
    expect(sheet.querySelector(".tm-m-sheet-body .tm-icon-fx")).not.toBeNull();
    expect(sheet.querySelector(".tm-m-sheet-footer .tm-icon-fx-apply")).not.toBeNull();

    await toggle("Switch Stroke on or off");
    await pause();
    expect(onStage("player_01_001.png").png).toBe(styled(SPRITE, 3));
    await click("Apply to icon");
    // Closing the sheet leaves the applied effects on the stage.
    await act(async () => document.querySelector<HTMLElement>(".tm-icon-editor-sheet-fx .tm-m-sheet-back")!.click());
    expect(onStage("player_01_001.png").png).toBe(styled(SPRITE, 3));
  });
});
