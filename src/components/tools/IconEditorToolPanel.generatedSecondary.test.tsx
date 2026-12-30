/**
 * @vitest-environment jsdom
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { act } from "react";
import { readFileSync } from "node:fs";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { initAppI18n } from "../../i18n";
import type { IconEditorFrameTextureUpdate } from "../../services/tauriIconEditor";
import { IconEditorToolPanel } from "./IconEditorToolPanel";
import {
  bitmapOf,
  button,
  click,
  sheetOf,
  stubBrowser,
  type SheetFrame,
} from "./iconEditorTestHarness";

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

const OUTLINED = [".####.", "#....#", "#.WW.#", ".####."];
/** The hole and one pixel under everything around it, but not outside the outline. */
const OUTLINED_FILL = [".oooo.", "oooooo", "oooooo", ".oooo."];

function filledRows({ pngDataUrl }: IconEditorFrameTextureUpdate): string[] {
  const { width, height, data } = bitmapOf(pngDataUrl);
  return Array.from({ length: height }, (_, y) =>
    Array.from({ length: width }, (_, x) => (data[(y * width + x) * 4 + 3] === 255 ? "o" : ".")).join(""),
  );
}

let root: Root;

async function openSheet(frames: Record<string, SheetFrame>): Promise<void> {
  const { info, extracted } = sheetOf("/game/icons/sheet-uhd.plist", frames);
  mocks.getIconEditorSheetInfo.mockResolvedValue(info);
  mocks.extractIconEditorFrames.mockResolvedValue(extracted);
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
  stubBrowser();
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
