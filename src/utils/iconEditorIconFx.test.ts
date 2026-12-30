/**
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defaultMassFxOptions } from "../domain/massFx";
import {
  drawing,
  pixelsOf,
  stubBrowser,
  toDataUrl,
} from "../components/tools/iconEditorTestHarness";
import type { IconFxResult } from "../services/tauriIconFx";
import { drawIconFx, type IconFxIcon } from "./iconEditorIconFx";
import { trimTransparentEdgesFromCanvas } from "./iconEditorCanvas";

const renderIconFx = vi.hoisted(() => vi.fn());
vi.mock("../services/tauriIconFx", () => ({ renderIconFx }));

const icon: IconFxIcon = {
  plistPath: "/game/icons/player_01-uhd.plist",
  sheet: "player_01-uhd",
  sprites: [{ name: "player_01_001.png", pngDataUrl: drawing(["W"]) }],
};
/** A styled sprite with an empty row on top, two below and an empty column at each side. */
const STYLED = ["....", ".W#.", ".#W.", "....", "...."];
const result: IconFxResult = {
  pixelArt: false,
  block: 1,
  sprites: [
    {
      name: "player_01_001.png",
      pngDataUrl: drawing(STYLED),
      size: { width: 4, height: 5 },
      offsetShift: { x: 0, y: -0.5 },
      trim: { left: 1, top: 1, right: 1, bottom: 2 },
    },
  ],
};

/** How often the pixels of a canvas were read back. */
let readBacks = 0;

beforeEach(() => {
  stubBrowser();
  readBacks = 0;
  // The context the harness gives a canvas, with its reads counted.
  const spy = vi.mocked(HTMLCanvasElement.prototype.getContext);
  const contextOf = spy.getMockImplementation() as unknown as (
    this: HTMLCanvasElement,
  ) => CanvasRenderingContext2D;
  spy.mockImplementation(function (this: HTMLCanvasElement) {
    const context = contextOf.call(this);
    return {
      ...context,
      getImageData: (...where: [number, number, number, number]) => {
        readBacks += 1;
        return context.getImageData(...where);
      },
    } as unknown as null;
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("drawIconFx", () => {
  it("cuts the empty edges the engine names, without reading the picture back", async () => {
    renderIconFx.mockResolvedValue({ result });
    const options = defaultMassFxOptions();
    const answer = await drawIconFx(icon, options);
    if (!answer || "error" in answer) throw new Error("no drawing");
    const frame = answer.drawing.frames["player_01_001.png"];

    expect(frame.trim).toEqual({ left: 1, top: 1, right: 1, bottom: 2 });
    expect(toDataUrl(pixelsOf(frame.displayCanvas))).toBe(drawing(["W#", "#W"]));
    expect(toDataUrl(pixelsOf(frame.sourceCanvas))).toBe(drawing(STYLED));
    expect(readBacks).toBe(0);
    // The engine's edges are the ones the editor would find on the canvas itself.
    expect(trimTransparentEdgesFromCanvas(frame.sourceCanvas)).toEqual(frame.trim);

    // The drawing says what it is of, which is how Apply knows that it may take it.
    expect(answer.drawing.icon).toBe(icon);
    expect(answer.drawing.options).toBe(options);
  });

  it("hands on what the engine refuses, and that there is no engine", async () => {
    renderIconFx.mockResolvedValue({ error: "This style needs too much memory." });
    expect(await drawIconFx(icon, defaultMassFxOptions())).toEqual({
      error: "This style needs too much memory.",
    });
    renderIconFx.mockResolvedValue(null);
    expect(await drawIconFx(icon, defaultMassFxOptions())).toBeNull();
  });
});
