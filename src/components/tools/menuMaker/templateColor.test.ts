import { describe, expect, it } from "vitest";
import { rgbToHsv } from "../../../domain/color";
import type { RgbColor } from "../hsvSlider";
import { colorOfPixels, DEFAULT_TRACK_BASE, templateColorTracks, templateTrackBase } from "./templateColor";

const pixels = (...colors: [number, number, number, number][]): Uint8ClampedArray =>
  new Uint8ClampedArray(colors.flat());

describe("the color of a template", () => {
  it("is that of its face, not of the dark outline and the clear pixels around it", () => {
    const face: [number, number, number, number] = [255, 64, 32, 255];
    const color = colorOfPixels(pixels(face, face, [8, 8, 10, 255], [0, 0, 255, 20], [0, 255, 0, 0]));
    const [hue, saturation] = rgbToHsv(...(color ?? [0, 0, 0]));
    expect(hue * 360).toBeCloseTo(9, 0);
    expect(saturation).toBeGreaterThan(0.8);
  });

  it("is none for a picture with nothing on it", () => {
    expect(colorOfPixels(pixels([255, 0, 0, 0], [0, 0, 0, 10]))).toBeNull();
  });
});

describe("the color the tracks start from", () => {
  const GRAY: RgbColor = [0.8, 0.8, 0.8];

  it("is the template's, with the tint multiplied in first", () => {
    for (const channel of ["hueDeg", "satDelta", "valDelta"] as const) {
      expect(templateTrackBase(channel, [1, 0.5, 0], null)).toEqual([1, 0.5, 0]);
      expect(templateTrackBase(channel, [1, 0.5, 0], "#ff0000")).toEqual([1, 0, 0]);
    }
  });

  it("is the tint's for hue and saturation where the template is gray, and plain where nothing has a color", () => {
    for (const channel of ["hueDeg", "satDelta"] as const) {
      expect(templateTrackBase(channel, GRAY, "#ff0000")).toEqual([0.8, 0, 0]);
      // Black takes no tint at all.
      expect(templateTrackBase(channel, [0, 0, 0], "#0000ff")).toEqual([0, 0, 1]);
      expect(templateTrackBase(channel, GRAY, null)).toBe(DEFAULT_TRACK_BASE);
      expect(templateTrackBase(channel, null, "#ffffff")).toBe(DEFAULT_TRACK_BASE);
    }
  });

  it("is the gray itself for brightness, which works on gray", () => {
    expect(templateTrackBase("valDelta", GRAY, null)).toEqual(GRAY);
    expect(templateTrackBase("valDelta", [0, 0, 0], "#0000ff")).toEqual([0, 0, 0]);
    expect(templateTrackBase("valDelta", null, null)).toBe(DEFAULT_TRACK_BASE);
  });

  it("is a faint color itself for saturation, which makes it vivid, but not for a color wheel", () => {
    const faint: RgbColor = [0.76, 0.76, 0.8];
    expect(templateTrackBase("satDelta", faint, null)).toEqual(faint);
    expect(templateTrackBase("hueDeg", faint, null)).toBe(DEFAULT_TRACK_BASE);
  });
});

describe("the tracks of a template's colors", () => {
  const AQUA: RgbColor = [0.2, 0.8, 0.8];
  const NO_CHANGE = { hueDeg: 0, satDelta: 0, valDelta: 0 };
  type Track = { stops: string[]; thumb: string };
  const tracks = (...given: Parameters<typeof templateColorTracks>): Record<"hue" | "sat" | "val", Track> => {
    const styles = templateColorTracks(...given) as Record<string, Record<string, string>>;
    const read = (channel: string): Track => ({
      stops: styles[channel]["--hsv-track"].match(/rgb\([^)]*\)/g) ?? [],
      thumb: styles[channel]["--hsv-thumb"],
    });
    return { hue: read("hueDeg"), sat: read("satDelta"), val: read("valDelta") };
  };

  it("run from gray to vivid, and from black to white, with the color as it is in the middle", () => {
    const { hue, sat, val } = tracks(AQUA, null, NO_CHANGE);
    expect([sat.stops[0], sat.stops[6], sat.stops[12]]).toEqual(["rgb(204 204 204)", "rgb(51 204 204)", "rgb(0 204 204)"]);
    expect([val.stops[0], val.stops[6], val.stops[12]]).toEqual(["rgb(0 0 0)", "rgb(51 204 204)", "rgb(255 255 255)"]);
    expect([hue.thumb, sat.thumb, val.thumb]).toEqual(Array(3).fill("rgb(51 204 204)"));
  });

  it("show the other two changes, and the thumb all three", () => {
    const { hue, sat, val } = tracks(AQUA, null, { hueDeg: 180, satDelta: -0.75, valDelta: -0.5 });
    // Half a turn from aqua is red. With the saturation gone every turn is the same gray.
    expect(sat.stops[12]).toBe("rgb(102 0 0)");
    expect(new Set(hue.stops)).toEqual(new Set(["rgb(102 102 102)"]));
    expect(val.stops[6]).toBe("rgb(204 204 204)");
    expect([hue.thumb, sat.thumb, val.thumb]).toEqual(Array(3).fill("rgb(102 102 102)"));
  });

  it("keep a gray template gray along the brightness, as the engine does", () => {
    const { val } = tracks([0.5, 0.5, 0.5], null, { hueDeg: 90, satDelta: 1, valDelta: 0 });
    expect(val.thumb).toBe("rgb(128 128 128)");
    for (const stop of val.stops) {
      const [r, g, b] = (stop.match(/\d+/g) ?? []).map(Number);
      expect([g, b]).toEqual([r, r]);
    }
  });
});
