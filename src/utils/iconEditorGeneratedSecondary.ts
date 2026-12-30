/**
 * Builds a secondary-color sprite for an icon from its other sprites.
 *
 * Icon format: sprites stack as glow, secondary, primary, extra. The primary carries the color 1
 * artwork and leaves transparent holes where color 2 shows. The outline is in the primary or, in
 * many packs, in the extra sprite on top. The secondary sits behind both, so the generated one is
 * flat white (tinted by the game) and covers everything inside the outline, plus one pixel hidden
 * under the outline. Without that pixel the background shows between fill and outline as a thin
 * line whenever the icon is drawn scaled or turned.
 */

/** Same shape as `ImageData`, so the fill can be tested without a canvas. */
export type SecondaryPixels = {
  width: number;
  height: number;
  data: Uint8ClampedArray;
};

/** A sprite and its plist offset (center of the sprite, Y up). */
export type SecondarySourceLayer = {
  pixels: SecondaryPixels;
  offset: { x: number; y: number };
};

/** What a pixel is, seen from the outside of the icon. */
export const SECONDARY_REGION = {
  outside: 0,
  outline: 1,
  interior: 2,
} as const;

/** Pixels fainter than this never close an outline, so stray soft pixels are not walls. */
const WALL_ALPHA_MIN = 96;
/** From here on a pixel hides what is behind it. Some packs store solid artwork at alpha 238. */
const OPAQUE_ALPHA_MIN = 230;
/** Outlines are black; anti-aliasing against white artwork passes through the greys. */
const OUTLINE_CHANNEL_MAX = 96;

/** Labels every pixel of the visible icon artwork with a `SECONDARY_REGION`. */
export function classifySecondaryRegions(icon: SecondaryPixels): Uint8Array {
  const { width, height, data } = icon;
  const count = width * height;
  const { outside, outline, interior } = SECONDARY_REGION;
  const regions = new Uint8Array(count).fill(interior);
  if (count === 0) {
    return regions;
  }
  const alphaAt = (index: number): number => data[index * 4 + 3];
  const queue = new Int32Array(count);
  let tail = 0;
  const mark = (index: number, region: number): void => {
    regions[index] = region;
    queue[tail] = index;
    tail += 1;
  };

  // Seep in from the sprite edges. Moving only sideways and up or down keeps a one-pixel
  // diagonal line watertight. Once on a semi-transparent pixel, only move towards more opaque
  // ones: that takes the soft outer edge of the outline but stops at its ridge.
  const canEnter = (from: number, to: number): boolean => {
    const alpha = alphaAt(to);
    return alpha < WALL_ALPHA_MIN
      ? alphaAt(from) < WALL_ALPHA_MIN
      : alpha < OPAQUE_ALPHA_MIN && alpha >= alphaAt(from);
  };
  const enterFromEdge = (index: number): void => {
    if (regions[index] === interior && alphaAt(index) < OPAQUE_ALPHA_MIN) {
      mark(index, outside);
    }
  };
  for (let x = 0; x < width; x += 1) {
    enterFromEdge(x);
    enterFromEdge((height - 1) * width + x);
  }
  for (let y = 0; y < height; y += 1) {
    enterFromEdge(y * width);
    enterFromEdge(y * width + width - 1);
  }
  for (let head = 0; head < tail; head += 1) {
    const index = queue[head];
    const x = index % width;
    const visit = (next: number): void => {
      if (regions[next] === interior && canEnter(index, next)) {
        mark(next, outside);
      }
    };
    if (x > 0) visit(index - 1);
    if (x < width - 1) visit(index + 1);
    if (index >= width) visit(index - width);
    if (index < count - width) visit(index + width);
  }

  // Grain in soft smoke or shadows leaves lone see-through pixels behind. They are not interior.
  // Every see-through pixel on the sprite edge is outside already, so all four sides exist.
  for (let index = 0; index < count; index += 1) {
    if (
      regions[index] === interior &&
      alphaAt(index) < OPAQUE_ALPHA_MIN &&
      regions[index - 1] === outside &&
      regions[index + 1] === outside &&
      regions[index - width] === outside &&
      regions[index + width] === outside
    ) {
      regions[index] = outside;
    }
  }

  // The outline is the opaque rim of what is left, plus the dark line work connected to it.
  const isOpaque = (index: number): boolean => alphaAt(index) >= OPAQUE_ALPHA_MIN;
  const isDark = (index: number): boolean =>
    Math.max(data[index * 4], data[index * 4 + 1], data[index * 4 + 2]) <= OUTLINE_CHANNEL_MAX;
  tail = 0;
  for (let index = 0; index < count; index += 1) {
    if (regions[index] !== interior || !isOpaque(index)) {
      continue;
    }
    const x = index % width;
    const onSpriteEdge = x === 0 || x === width - 1 || index < width || index >= count - width;
    if (
      onSpriteEdge ||
      regions[index - 1] === outside ||
      regions[index + 1] === outside ||
      regions[index - width] === outside ||
      regions[index + width] === outside
    ) {
      mark(index, outline);
    }
  }
  for (let head = 0; head < tail; head += 1) {
    if (!isDark(queue[head])) {
      continue;
    }
    const x = queue[head] % width;
    const y = (queue[head] - x) / width;
    for (let ny = Math.max(0, y - 1); ny <= Math.min(height - 1, y + 1); ny += 1) {
      for (let nx = Math.max(0, x - 1); nx <= Math.min(width - 1, x + 1); nx += 1) {
        const next = ny * width + nx;
        if (regions[next] === interior && isOpaque(next) && isDark(next)) {
          mark(next, outline);
        }
      }
    }
  }
  return regions;
}

/**
 * True for an outline pixel next to the interior with no outside pixel around it, not even
 * diagonally. Scaling blends neighboring pixels, so fill any closer to the outside would show as
 * a colored fringe around the icon. Outlines one pixel wide therefore get no overlap.
 */
function isUnderOutline(
  regions: Uint8Array,
  width: number,
  height: number,
  index: number,
): boolean {
  const x = index % width;
  const y = (index - x) / width;
  const onSpriteEdge = x === 0 || x === width - 1 || y === 0 || y === height - 1;
  if (regions[index] !== SECONDARY_REGION.outline || onSpriteEdge) {
    return false;
  }
  let touchesInterior = false;
  for (const row of [index - width, index, index + width]) {
    for (let next = row - 1; next <= row + 1; next += 1) {
      if (regions[next] === SECONDARY_REGION.outside) {
        return false;
      }
      touchesInterior ||= regions[next] === SECONDARY_REGION.interior;
    }
  }
  return touchesInterior;
}

/**
 * The icon as it looks in front of the secondary: `extra` over `primary`.
 * The result stays on the primary's pixel grid, so the generated sprite does too.
 */
export function composeSecondarySource(
  primary: SecondarySourceLayer,
  extra: SecondarySourceLayer | null,
): SecondarySourceLayer {
  if (!extra) {
    return primary;
  }
  const base = primary.pixels;
  const top = extra.pixels;
  // Top-left corner of the extra sprite in primary pixels (Y down).
  const extraX = Math.round(extra.offset.x - primary.offset.x + (base.width - top.width) / 2);
  const extraY = Math.round(primary.offset.y - extra.offset.y + (base.height - top.height) / 2);
  const left = Math.min(0, extraX);
  const upper = Math.min(0, extraY);
  const width = Math.max(base.width, extraX + top.width) - left;
  const height = Math.max(base.height, extraY + top.height) - upper;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < base.height; y += 1) {
    data.set(
      base.data.subarray(y * base.width * 4, (y + 1) * base.width * 4),
      ((y - upper) * width - left) * 4,
    );
  }
  for (let y = 0; y < top.height; y += 1) {
    for (let x = 0; x < top.width; x += 1) {
      const from = (y * top.width + x) * 4;
      const to = ((y + extraY - upper) * width + x + extraX - left) * 4;
      const topAlpha = top.data[from + 3] / 255;
      const baseAlpha = (data[to + 3] / 255) * (1 - topAlpha);
      const alpha = topAlpha + baseAlpha;
      if (alpha === 0) {
        continue;
      }
      for (let channel = 0; channel < 3; channel += 1) {
        data[to + channel] =
          (top.data[from + channel] * topAlpha + data[to + channel] * baseAlpha) / alpha;
      }
      data[to + 3] = alpha * 255;
    }
  }
  return {
    pixels: { width, height, data },
    offset: {
      x: primary.offset.x + left + (width - base.width) / 2,
      y: primary.offset.y - upper - (height - base.height) / 2,
    },
  };
}

/**
 * White wherever the icon is inside its outline and one pixel under the outline, transparent
 * everywhere else, with the offset that lines it up with the primary. Returns null when the
 * outline encloses nothing.
 */
export function generateSecondaryLayer(
  primary: SecondarySourceLayer,
  extra: SecondarySourceLayer | null,
): SecondarySourceLayer | null {
  const source = composeSecondarySource(primary, extra);
  const { width, height } = source.pixels;
  const regions = classifySecondaryRegions(source.pixels);
  const data = new Uint8ClampedArray(regions.length * 4);
  let filled = false;
  for (let index = 0; index < regions.length; index += 1) {
    if (
      regions[index] === SECONDARY_REGION.interior ||
      isUnderOutline(regions, width, height, index)
    ) {
      data.fill(255, index * 4, index * 4 + 4);
      filled = true;
    }
  }
  return filled ? { pixels: { width, height, data }, offset: source.offset } : null;
}

/** A trimmed sprite as the Icon Editor holds it. */
export type SecondarySprite = {
  canvas: HTMLCanvasElement;
  offset: { x: number; y: number };
};

/** `generateSecondaryLayer` for the canvases the Icon Editor works with. */
export function generateSecondarySprite(
  primary: SecondarySprite,
  extra: SecondarySprite | null,
): SecondarySprite | null {
  const primaryLayer = readSecondarySource(primary);
  const generated =
    primaryLayer && generateSecondaryLayer(primaryLayer, extra && readSecondarySource(extra));
  if (!generated) {
    return null;
  }
  const { width, height, data } = generated.pixels;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) {
    return null;
  }
  const image = context.createImageData(width, height);
  image.data.set(data);
  context.putImageData(image, 0, 0);
  return { canvas, offset: generated.offset };
}

function readSecondarySource({ canvas, offset }: SecondarySprite): SecondarySourceLayer | null {
  const context = canvas.getContext("2d");
  return context
    ? { pixels: context.getImageData(0, 0, canvas.width, canvas.height), offset }
    : null;
}
