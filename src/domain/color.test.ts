import { describe, expect, it } from "vitest";
import { hexToHsv, hexToRgbBytes, hsvToHex, normalizeHexColor, rgbBytesToHex } from "./color";

describe("hex colours", () => {
  it("normalizes what someone may type", () => {
    expect(normalizeHexColor(" #abc ")).toBe("#AABBCC");
    expect(normalizeHexColor("12ab9F")).toBe("#12AB9F");
    for (const text of ["", "#", "#12", "#12345", "#1234567", "#ggg", "red", "##123456"]) {
      expect(normalizeHexColor(text)).toBeNull();
    }
  });

  it("goes to bytes and back, and clamps", () => {
    expect(hexToRgbBytes("#FF7A1A")).toEqual([255, 122, 26]);
    expect(rgbBytesToHex([255, 122, 26])).toBe("#FF7A1A");
    expect(rgbBytesToHex([-4, 300, 9.6])).toBe("#00FF0A");
  });
});

describe("hue, saturation and value", () => {
  it("gives every colour back as it was", () => {
    // Every 5th step of each channel, and the last one.
    const steps = [...Array.from({ length: 51 }, (_, index) => index * 5), 255];
    for (const r of steps) {
      for (const g of steps) {
        for (const b of steps) {
          const hex = rgbBytesToHex([r, g, b]);
          if (hsvToHex(hexToHsv(hex)) !== hex) {
            throw new Error(`${hex} came back as ${hsvToHex(hexToHsv(hex))}`);
          }
        }
      }
    }
  });

  it("keeps what grey and black do not have", () => {
    const blue = hexToHsv("#3366CC");
    expect(hexToHsv("#808080", blue).h).toBe(blue.h);
    expect(hexToHsv("#000000", blue)).toEqual({ h: blue.h, s: blue.s, v: 0 });
    expect(hexToHsv("#FF0000", blue).h).toBe(0);
  });
});
