/** Colour math shared by the colour picker and the HSV sliders. Channels are 0–1 unless noted. */

export function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

export function rgbToHsv(r: number, g: number, b: number): [number, number, number] {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  const v = max;
  const s = max <= 1e-6 ? 0 : delta / max;
  let h = 0;
  if (delta > 1e-6) {
    if (max === r) {
      h = ((g - b) / delta) % 6;
    } else if (max === g) {
      h = (b - r) / delta + 2;
    } else {
      h = (r - g) / delta + 4;
    }
    h /= 6;
    if (h < 0) {
      h += 1;
    }
  }
  return [h, s, v];
}

export function hsvToRgb(h: number, s: number, v: number): [number, number, number] {
  const h6 = (((h % 1) + 1) % 1) * 6;
  const i = Math.floor(h6);
  const f = h6 - i;
  const p = v * (1 - s);
  const q = v * (1 - f * s);
  const t = v * (1 - (1 - f) * s);
  switch (i) {
    case 0:
      return [v, t, p];
    case 1:
      return [q, v, p];
    case 2:
      return [p, v, t];
    case 3:
      return [p, q, v];
    case 4:
      return [t, p, v];
    default:
      return [v, p, q];
  }
}

/** Red, green and blue as whole numbers from 0 to 255. */
export type RgbBytes = [number, number, number];

/** Hue in degrees (0–360), saturation and value 0–1. */
export type Hsv = { h: number; s: number; v: number };

/**
 * What someone may type for a colour (`#RGB` or `#RRGGBB`, with or without the `#`) as uppercase
 * `#RRGGBB`, or null when it is not a colour.
 */
export function normalizeHexColor(text: string): string | null {
  const match = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(text.trim());
  if (!match) {
    return null;
  }
  const digits = match[1].length === 3 ? match[1].replace(/./g, "$&$&") : match[1];
  return `#${digits.toUpperCase()}`;
}

/** The channels of a normalized `#RRGGBB`. */
export function hexToRgbBytes(hex: string): RgbBytes {
  const value = Number.parseInt(hex.slice(1), 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

export function rgbBytesToHex(rgb: Readonly<RgbBytes>): string {
  const digits = rgb.map((channel) =>
    Math.min(255, Math.max(0, Math.round(channel)))
      .toString(16)
      .padStart(2, "0"),
  );
  return `#${digits.join("").toUpperCase()}`;
}

export function hsvToHex({ h, s, v }: Hsv): string {
  const [r, g, b] = hsvToRgb(h / 360, s, v);
  return rgbBytesToHex([r * 255, g * 255, b * 255]);
}

/**
 * The hue, saturation and value of a colour. Grey has no hue and black has no saturation either,
 * so those are taken from `previous`: a drag through black comes back to the colour it left.
 */
export function hexToHsv(hex: string, previous?: Readonly<Hsv>): Hsv {
  const [r, g, b] = hexToRgbBytes(hex);
  const [h, s, v] = rgbToHsv(r / 255, g / 255, b / 255);
  if (!previous) {
    return { h: h * 360, s, v };
  }
  return { h: s === 0 ? previous.h : h * 360, s: v === 0 ? previous.s : s, v };
}
