import { describe, expect, it } from "vitest";
import { rgbToHsv } from "../../../domain/color";
import { colorOfPixels, DEFAULT_HUE_BASE, templateHueBase } from "./templateColor";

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

describe("the color a hue is turned of", () => {
  it("is the template's, with the tint multiplied in first", () => {
    expect(templateHueBase([1, 0.5, 0], null)).toEqual([1, 0.5, 0]);
    expect(templateHueBase([1, 0.5, 0], "#ff0000")).toEqual([1, 0, 0]);
  });

  it("is the tint's where the template is gray, and a plain color where nothing has a hue", () => {
    expect(templateHueBase([0.8, 0.8, 0.8], "#ff0000")).toEqual([0.8, 0, 0]);
    // Black takes no tint at all.
    expect(templateHueBase([0, 0, 0], "#0000ff")).toEqual([0, 0, 1]);
    expect(templateHueBase([0.8, 0.8, 0.8], null)).toBe(DEFAULT_HUE_BASE);
    expect(templateHueBase(null, "#ffffff")).toBe(DEFAULT_HUE_BASE);
  });
});
