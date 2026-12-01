import { describe, expect, it } from "vitest";
import {
  applyHsvDeltaToRgb,
  buildHsvTrackGradient,
  formatHsvReadout,
  hsvReadoutUnit,
  hsvToRgb,
  parseHsvReadout,
  rgbCss,
  rgbToHsv,
  sliderTrackStyle,
  type RgbColor,
} from "./hsvSlider";

const toByte = (color: RgbColor): number[] => color.map((channel) => Math.round(channel * 255));

/** Geode identity base from the TM2 redesign spec: #3EEFD0 / rgb(62, 239, 208). */
const GEODE_BASE: RgbColor = [62 / 255, 239 / 255, 208 / 255];

describe("hsvSlider math (TM2 redesign live-HSV acceptance)", () => {
  it("recolors the Geode base at hue 80° / sat +40% / val +20% to rgb(81, 51, 242)", () => {
    const out = applyHsvDeltaToRgb(GEODE_BASE, { hueDeg: 80, satDelta: 0.4, valDelta: 0.2 });
    expect(toByte(out)).toEqual([81, 51, 242]);
  });

  it("is the identity at 0° / 0% / 0%", () => {
    const out = applyHsvDeltaToRgb(GEODE_BASE, { hueDeg: 0, satDelta: 0, valDelta: 0 });
    expect(toByte(out)).toEqual([62, 239, 208]);
  });

  it("round-trips rgb → hsv → rgb", () => {
    const [h, s, v] = rgbToHsv(...GEODE_BASE);
    expect(toByte(hsvToRgb(h, s, v))).toEqual([62, 239, 208]);
  });

  it("paints the slider track with 13 stops from 0% to 100%", () => {
    const gradient = buildHsvTrackGradient(
      GEODE_BASE,
      { hueDeg: 80, satDelta: 0.4, valDelta: 0.2 },
      "hueDeg",
      -180,
      180,
    );
    const stops = gradient.replace(/^linear-gradient\(90deg, /, "").replace(/\)$/, "").split(/,\s(?=rgb)/);
    expect(stops).toHaveLength(13);
    expect(stops[0]).toMatch(/ 0%$/);
    expect(stops[12]).toMatch(/ 100%$/);
  });
});

describe("live HSV paint and readout (PC Slider C)", () => {
  it("paints the PC meter through --hsv-track / --hsv-thumb with the recolored thumb", () => {
    const hsv = { hueDeg: 80, satDelta: 0.4, valDelta: 0.2 };
    const gradient = buildHsvTrackGradient(GEODE_BASE, hsv, "satDelta", -1, 1);
    const style = sliderTrackStyle(gradient, applyHsvDeltaToRgb(GEODE_BASE, hsv));
    expect(style["--hsv-track"]).toBe(gradient);
    expect(style["--hsv-thumb"]).toBe("rgb(81 51 242)");
    // Android keeps its own range variables.
    expect(style["--tm-geode-track"]).toBe(gradient);
    expect(rgbCss(GEODE_BASE)).toBe("rgb(62 239 208)");
  });

  it("formats readouts in degrees and percent, signed", () => {
    const hue = hsvReadoutUnit("hueDeg");
    const sat = hsvReadoutUnit("satDelta");
    expect(formatHsvReadout(80, hue.scale, hue.unit)).toBe("+80°");
    expect(formatHsvReadout(0.4, sat.scale, sat.unit)).toBe("+40%");
    expect(formatHsvReadout(-0.2, sat.scale, sat.unit)).toBe("-20%");
    expect(formatHsvReadout(-0.001, sat.scale, sat.unit)).toBe("0%");
    expect(formatHsvReadout(45, 1, "°", false)).toBe("45°");
  });

  it("parses typed readouts back into slider units", () => {
    expect(parseHsvReadout("+80°", 1)).toBe(80);
    expect(parseHsvReadout("40", 100)).toBeCloseTo(0.4);
    expect(parseHsvReadout("-12,5 %", 100)).toBeCloseTo(-0.125);
    expect(parseHsvReadout("abc", 1)).toBeNull();
  });
});
