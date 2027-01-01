import { useEffect, useState } from "react";
import { hexToRgbBytes, rgbToHsv } from "../../../domain/color";
import type { RgbColor } from "../hsvSlider";
import { useAssetPreview } from "./thumbs";

/** The picture is looked at this small: the color of a button, not of its details. */
const SAMPLE_SIDE = 32;
/** Fainter pixels are the soft edge of the picture or its shadow. */
const MIN_ALPHA = 0.15;
/** Below this a color has no hue to speak of: turning it changes nothing. */
const MIN_SATURATION = 0.12;
/** The track of a hue before the color of the template is known, or when it has none. */
export const DEFAULT_HUE_BASE: RgbColor = [0.18, 0.72, 0.64];

/**
 * The color a picture has on the whole, from its RGBA bytes. Vivid and light pixels count more, as
 * in Geode Sprites: an outline in dark ink does not decide it. `null`: nothing is drawn.
 */
export function colorOfPixels(pixels: Uint8ClampedArray): RgbColor | null {
  const sum: RgbColor = [0, 0, 0];
  let total = 0;
  for (let at = 0; at + 3 < pixels.length; at += 4) {
    const alpha = pixels[at + 3] / 255;
    if (alpha < MIN_ALPHA) {
      continue;
    }
    const color: RgbColor = [pixels[at] / 255, pixels[at + 1] / 255, pixels[at + 2] / 255];
    const [, saturation, value] = rgbToHsv(...color);
    const weight = alpha * (0.25 + saturation) * (0.35 + value);
    color.forEach((channel, index) => {
      sum[index] += channel * weight;
    });
    total += weight;
  }
  return total > 0 ? [sum[0] / total, sum[1] / total, sum[2] / total] : null;
}

/**
 * The color a hue is turned of: the template's with its tint multiplied in, as the engine does it
 * first. A gray template has no hue, so the track then shows the tint's, or the plain wheel.
 */
export function templateHueBase(template: RgbColor | null, tint: string | null): RgbColor {
  const [r, g, b] = hexToRgbBytes(tint ?? "#ffffff").map((channel) => channel / 255);
  const tinted: RgbColor | null = template && [template[0] * r, template[1] * g, template[2] * b];
  const hasHue = (color: RgbColor | null): color is RgbColor =>
    color !== null && rgbToHsv(...color)[1] >= MIN_SATURATION;
  return [tinted, [r, g, b] as RgbColor].find(hasHue) ?? DEFAULT_HUE_BASE;
}

/** The color of a library picture. `null` until it is read, and when it cannot be. */
export function useAssetColor(id: string | null): RgbColor | null {
  const url = useAssetPreview(id);
  const [state, setState] = useState<{ url: string | null; color: RgbColor | null }>({ url: null, color: null });
  useEffect(() => {
    if (!url) {
      return;
    }
    let gone = false;
    const image = new Image();
    image.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = SAMPLE_SIDE;
      canvas.height = SAMPLE_SIDE;
      const context = canvas.getContext("2d", { willReadFrequently: true });
      if (gone || !context) {
        return;
      }
      context.drawImage(image, 0, 0, SAMPLE_SIDE, SAMPLE_SIDE);
      setState({ url, color: colorOfPixels(context.getImageData(0, 0, SAMPLE_SIDE, SAMPLE_SIDE).data) });
    };
    image.src = url;
    return () => {
      gone = true;
    };
  }, [url]);
  return state.url === url ? state.color : null;
}
