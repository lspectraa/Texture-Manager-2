import { useEffect, useState, type CSSProperties } from "react";
import { hexToRgbBytes, rgbToHsv } from "../../../domain/color";
import type { HsvDelta } from "../../../domain/operations";
import {
  applyHsvDeltaToRgb,
  buildHsvTrackGradient,
  sliderTrackStyle,
  type HsvChannel,
  type RgbColor,
} from "../hsvSlider";
import { useAssetPreview } from "./thumbs";

/** The picture is looked at this small: the color of a button, not of its details. */
const SAMPLE_SIDE = 32;
/** Fainter pixels are the soft edge of the picture or its shadow. */
const MIN_ALPHA = 0.15;
/** Below this a color is too faint to paint a color wheel with. */
const MIN_HUE_SATURATION = 0.12;
/**
 * Closer to gray than the faintest color of 8 bits: gray. The engine gives a gray no color, however
 * much saturation is added, but it does that to an off-white (`apply_hsv_delta`).
 */
const MIN_SATURATION = 0.5 / 255;
/** What the tracks are painted with before the template's color is known, or when it has none. */
export const DEFAULT_TRACK_BASE: RgbColor = [0.18, 0.72, 0.64];

/** How far each change of a template's color goes, both ways, and its smallest step (`raster.rs`). */
export const TEMPLATE_COLOR_RANGE: Record<HsvChannel, { limit: number; step: number }> = {
  hueDeg: { limit: 180, step: 1 },
  satDelta: { limit: 1, step: 0.01 },
  valDelta: { limit: 1, step: 0.01 },
};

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
 * The color a change starts from: the template's with its tint multiplied in, as the engine does
 * it first. Hue and saturation do nothing to a gray template, so their tracks then show the
 * tint's color, or a plain one. Brightness works on gray too, and shows the gray itself.
 */
export function templateTrackBase(
  channel: HsvChannel,
  template: RgbColor | null,
  tint: string | null,
): RgbColor {
  const [r, g, b] = hexToRgbBytes(tint ?? "#ffffff").map((part) => part / 255);
  const tinted: RgbColor | null = template && [template[0] * r, template[1] * g, template[2] * b];
  if (channel === "valDelta" && tinted) {
    return tinted;
  }
  const least = channel === "hueDeg" ? MIN_HUE_SATURATION : MIN_SATURATION;
  const hasColor = (color: RgbColor | null): color is RgbColor =>
    color !== null && rgbToHsv(...color)[1] >= least;
  return [tinted, [r, g, b] as RgbColor].find(hasColor) ?? DEFAULT_TRACK_BASE;
}

/**
 * The paint of a template's hue, saturation and brightness sliders. Each place on a track has the
 * color the template gets there, with the other two changes as they are.
 */
export function templateColorTracks(
  template: RgbColor | null,
  tint: string | null,
  change: HsvDelta,
): Record<HsvChannel, CSSProperties> {
  const paint = (channel: HsvChannel): CSSProperties => {
    const base = templateTrackBase(channel, template, tint);
    const gray = rgbToHsv(...base)[1] < MIN_SATURATION;
    const shown = gray ? { ...change, satDelta: 0 } : change;
    const { limit } = TEMPLATE_COLOR_RANGE[channel];
    return sliderTrackStyle(
      buildHsvTrackGradient(base, shown, channel, -limit, limit),
      applyHsvDeltaToRgb(base, shown),
    );
  };
  return { hueDeg: paint("hueDeg"), satDelta: paint("satDelta"), valDelta: paint("valDelta") };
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
