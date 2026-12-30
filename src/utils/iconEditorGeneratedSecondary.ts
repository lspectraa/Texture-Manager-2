/**
 * Builds a secondary-color sprite for an icon from its other sprites.
 *
 * Icon format: sprites stack as glow, secondary, primary, extra. The primary carries the color 1
 * artwork and leaves transparent holes where color 2 shows. The outline is in the primary or, in
 * many packs, in the extra sprite on top. The secondary sits behind both.
 *
 * Hand-made secondaries mostly cover just those holes and run about one pixel under the artwork
 * around them. The generated one does the same in flat white, which the game tints: every
 * see-through region inside the outline, plus a one-pixel stroke on every side. Without the stroke
 * the background shows as a thin line between color 2 and the outline whenever the icon is drawn
 * scaled or turned.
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

/** What a pixel of the visible artwork means for the secondary behind it. */
export const SECONDARY_REGION = {
  /** Around the icon. Color 2 would show here. */
  outside: 0,
  /** Outline or color 1 artwork that hides the secondary. */
  covered: 1,
  /** See-through and enclosed by the artwork: color 2 belongs here. */
  open: 2,
} as const;

/** Pixels fainter than this never close an outline, so stray soft pixels are not walls. */
const WALL_ALPHA_MIN = 96;
/** From here on a pixel hides what is behind it. Some packs store solid artwork at alpha 238. */
const OPAQUE_ALPHA_MIN = 230;
/** Outlines are black; anti-aliasing against white artwork passes through the greys. */
const OUTLINE_CHANNEL_MAX = 96;
/** Smaller see-through specks at the edge of the icon are soft pixels, not holes for color 2. */
const OPEN_REGION_MIN_PIXELS = 4;
/** Except when a speck is this much clearer than what is beside it: then it is a tiny hole. */
const TINY_HOLE_CONTRAST_MIN = 120;

/** The up to eight pixels around a pixel, corners included. */
function around(index: number, width: number, height: number): number[] {
  const x = index % width;
  const y = (index - x) / width;
  const next: number[] = [];
  for (let ny = Math.max(0, y - 1); ny <= Math.min(height - 1, y + 1); ny += 1) {
    for (let nx = Math.max(0, x - 1); nx <= Math.min(width - 1, x + 1); nx += 1) {
      if (nx !== x || ny !== y) {
        next.push(ny * width + nx);
      }
    }
  }
  return next;
}

/** Labels every pixel of the visible icon artwork with a `SECONDARY_REGION`. */
export function classifySecondaryRegions(icon: SecondaryPixels): Uint8Array {
  const { width, height, data } = icon;
  const count = width * height;
  const { outside, covered, open } = SECONDARY_REGION;
  const regions = new Uint8Array(count).fill(covered);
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
  const sides = (index: number): number[] => {
    const x = index % width;
    const next: number[] = [];
    if (x > 0) next.push(index - 1);
    if (x < width - 1) next.push(index + 1);
    if (index >= width) next.push(index - width);
    if (index < count - width) next.push(index + width);
    return next;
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
    if (regions[index] === covered && alphaAt(index) < OPAQUE_ALPHA_MIN) {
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
    for (const next of sides(queue[head])) {
      if (regions[next] === covered && canEnter(queue[head], next)) {
        mark(next, outside);
      }
    }
  }

  // What is still see-through is enclosed. Corners count as connected here, so that a skipped
  // speck never sits right beside a filled pixel.
  const isSeeThrough = (index: number): boolean =>
    regions[index] === covered && alphaAt(index) < OPAQUE_ALPHA_MIN;
  for (let start = 0; start < count; start += 1) {
    if (!isSeeThrough(start)) {
      continue;
    }
    tail = 0;
    mark(start, open);
    let touchesOutside = false;
    let clearest = 255;
    let beside = 255;
    for (let head = 0; head < tail; head += 1) {
      clearest = Math.min(clearest, alphaAt(queue[head]));
      for (const next of sides(queue[head])) {
        touchesOutside ||= regions[next] === outside;
        if (regions[next] !== open && !isSeeThrough(next)) {
          beside = Math.min(beside, alphaAt(next));
        }
      }
      for (const next of around(queue[head], width, height)) {
        if (isSeeThrough(next)) {
          mark(next, open);
        }
      }
    }
    if (
      touchesOutside &&
      tail < OPEN_REGION_MIN_PIXELS &&
      beside - clearest < TINY_HOLE_CONTRAST_MIN
    ) {
      for (let member = 0; member < tail; member += 1) {
        regions[queue[member]] = outside;
      }
    }
  }

  // Color 1 art that fades into a hole lets a little color 2 through until it is fully opaque.
  // Follow it that far, or the fill ends in a visible edge. Dark pixels are the soft edge of the
  // outline, where the stroke is enough.
  const isDark = (index: number): boolean =>
    Math.max(data[index * 4], data[index * 4 + 1], data[index * 4 + 2]) <= OUTLINE_CHANNEL_MAX;
  tail = 0;
  for (let index = 0; index < count; index += 1) {
    if (regions[index] === open) {
      mark(index, open);
    }
  }
  for (let head = 0; head < tail; head += 1) {
    for (const next of sides(queue[head])) {
      if (regions[next] === covered && alphaAt(next) < 255 && !isDark(next)) {
        mark(next, open);
      }
    }
  }

  // Where an outline is soft all the way through, the seeping stopped on its ridge. The ridge is
  // the outline there, not the outside.
  for (let index = 0; index < count; index += 1) {
    if (
      regions[index] === outside &&
      alphaAt(index) >= WALL_ALPHA_MIN &&
      sides(index).some((next) => regions[next] === open)
    ) {
      regions[index] = covered;
    }
  }
  return regions;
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
 * White in every open region of the icon and one pixel around it, transparent everywhere else,
 * with the offset that lines it up with the primary. Returns null when nothing is open.
 *
 * The stroke goes to all eight neighbors, because smoothing blends two by two pixels: whichever
 * open pixel is involved, color 2 is behind the others too. It lies under artwork, which is drawn
 * on top, so the outline looks the same. Only pixels outside the icon stay empty.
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
    if (regions[index] !== SECONDARY_REGION.open) {
      continue;
    }
    filled = true;
    for (const next of [index, ...around(index, width, height)]) {
      if (regions[next] !== SECONDARY_REGION.outside) {
        data.fill(255, next * 4, next * 4 + 4);
      }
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
