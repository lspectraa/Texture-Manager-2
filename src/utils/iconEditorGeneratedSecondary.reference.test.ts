/**
 * The secondary color generator against the plain way of writing it.
 *
 * The generator works on typed arrays with a rim around the sprite, so that it allocates nothing
 * per pixel. The functions below are the same rules written the plain way, one small array per
 * pixel, as the generator was first written. Both must label and fill every pixel the same on
 * artwork of every kind, generated here from fixed seeds.
 */
import { describe, expect, it } from "vitest";
import {
  classifySecondaryRegions,
  composeSecondarySource,
  generateSecondaryLayer,
  SECONDARY_REGION,
  type SecondaryPixels,
  type SecondarySourceLayer,
} from "./iconEditorGeneratedSecondary";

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
function plainRegions(icon: SecondaryPixels): Uint8Array {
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
function plainSource(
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
function plainLayer(
  primary: SecondarySourceLayer,
  extra: SecondarySourceLayer | null,
): SecondarySourceLayer | null {
  const source = plainSource(primary, extra);
  const { width, height } = source.pixels;
  const regions = plainRegions(source.pixels);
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

/** A repeatable random number in [0, 1). */
function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = state;
    mixed = Math.imul(mixed ^ (mixed >>> 15), mixed | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

/** The alphas the rules tell apart, and the values right beside each limit. */
const ALPHAS = [0, 1, 40, 95, 96, 97, 128, 200, 229, 230, 231, 238, 254, 255];
/** Channel values on both sides of what counts as an outline. */
const SHADES = [0, 60, 96, 97, 160, 255];

/** Every pixel on its own: the hardest case for the fill, with specks and ridges everywhere. */
function noise(width: number, height: number, seed: number): SecondaryPixels {
  const random = seeded(seed);
  const pick = (values: readonly number[]) => values[Math.floor(random() * values.length)];
  const data = new Uint8ClampedArray(width * height * 4);
  for (let index = 0; index < width * height; index += 1) {
    data.set([pick(SHADES), pick(SHADES), pick(SHADES), pick(ALPHAS)], index * 4);
  }
  return { width, height, data };
}

/**
 * Artwork like an icon's: a few outlined shapes with see-through windows, soft edges, fades and
 * stray specks. `margin` leaves empty pixels around it, or none, so shapes also touch the edge.
 */
function artwork(width: number, height: number, seed: number, margin: number): SecondaryPixels {
  const random = seeded(seed);
  const data = new Uint8ClampedArray(width * height * 4);
  const put = (x: number, y: number, pixel: readonly number[]): void => {
    if (x >= margin && y >= margin && x < width - margin && y < height - margin) {
      data.set(pixel, (y * width + x) * 4);
    }
  };
  for (let shape = 0; shape < 5; shape += 1) {
    const centerX = random() * width;
    const centerY = random() * height;
    const radius = 3 + random() * Math.min(width, height) * 0.35;
    const outline = 1 + random() * 2.5;
    const window = radius * (0.2 + random() * 0.5);
    const windowAlpha = ALPHAS[Math.floor(random() * 9)];
    const square = random() < 0.5;
    for (let y = Math.floor(centerY - radius - 2); y <= centerY + radius + 2; y += 1) {
      for (let x = Math.floor(centerX - radius - 2); x <= centerX + radius + 2; x += 1) {
        const far = square
          ? Math.max(Math.abs(x - centerX), Math.abs(y - centerY))
          : Math.hypot(x - centerX, y - centerY);
        if (far > radius + 0.5) {
          continue;
        }
        if (far > radius - 0.5) {
          put(x, y, [0, 0, 0, Math.round((radius + 0.5 - far) * 255)]);
        } else if (far > radius - outline) {
          put(x, y, [0, 0, 0, random() < 0.1 ? 238 : 255]);
        } else if (far < window) {
          put(x, y, [255, 255, 255, windowAlpha]);
        } else if (far < window + 2) {
          // The art fades into the window.
          put(x, y, [250, 240, 230, Math.round(120 + (far - window) * 60)]);
        } else {
          put(x, y, [255, 255, 255, random() < 0.05 ? 238 : 255]);
        }
      }
    }
  }
  for (let speck = 0; speck < 12; speck += 1) {
    const x = Math.floor(random() * width);
    const y = Math.floor(random() * height);
    put(x, y, [SHADES[speck % SHADES.length], 40, 200, ALPHAS[speck % ALPHAS.length]]);
  }
  return { width, height, data };
}

function expectSameLayer(
  made: SecondarySourceLayer | null,
  wanted: SecondarySourceLayer | null,
): void {
  if (!made || !wanted) {
    expect(made).toBe(wanted);
    return;
  }
  expect(made.offset).toEqual(wanted.offset);
  expect([made.pixels.width, made.pixels.height]).toEqual([
    wanted.pixels.width,
    wanted.pixels.height,
  ]);
  // One comparison of the bytes: a message with every pixel would be unreadable.
  expect(Buffer.from(made.pixels.data).equals(Buffer.from(wanted.pixels.data))).toBe(true);
}

const SIZES: readonly (readonly [number, number])[] = [
  [1, 1],
  [1, 7],
  [7, 1],
  [2, 2],
  [3, 5],
  [16, 16],
  [33, 20],
  [64, 48],
];

describe("secondary generator against the plain version", () => {
  it("labels random pixels the same", () => {
    let seed = 1;
    for (const [width, height] of SIZES) {
      for (let round = 0; round < 40; round += 1) {
        const icon = noise(width, height, seed);
        seed += 1;
        expect([...classifySecondaryRegions(icon)]).toEqual([...plainRegions(icon)]);
      }
    }
  });

  it("labels and fills icon-like artwork the same", () => {
    let open = 0;
    for (let seed = 1; seed <= 120; seed += 1) {
      const icon = artwork(24 + (seed % 5) * 13, 20 + (seed % 7) * 9, seed, seed % 3);
      const labels = classifySecondaryRegions(icon);
      expect(Buffer.from(labels).equals(Buffer.from(plainRegions(icon)))).toBe(true);
      open += labels.includes(SECONDARY_REGION.open) ? 1 : 0;
      const primary = { pixels: icon, offset: { x: seed % 4, y: -(seed % 3) } };
      expectSameLayer(generateSecondaryLayer(primary, null), plainLayer(primary, null));
    }
    // The artwork has to exercise the fill, not just the empty answer.
    expect(open).toBeGreaterThan(60);
  });

  it("stacks an extra sprite the same, wherever it lies", () => {
    for (let seed = 1; seed <= 80; seed += 1) {
      const primary = {
        pixels: artwork(30 + (seed % 4) * 7, 26 + (seed % 3) * 11, seed, 1),
        offset: { x: (seed % 5) - 2, y: (seed % 4) - 1.5 },
      };
      const extra = {
        // Noise has every alpha, so the blend is checked beside its two shortcuts.
        pixels:
          seed % 2 === 0
            ? noise(8 + (seed % 9) * 5, 6 + (seed % 6) * 7, 1000 + seed)
            : artwork(12 + (seed % 9) * 5, 10 + (seed % 6) * 7, 2000 + seed, 0),
        offset: { x: (seed % 13) - 6.5, y: 5 - (seed % 11) },
      };
      const made = composeSecondarySource(primary, extra);
      const wanted = plainSource(primary, extra);
      expectSameLayer(made, wanted);
      expectSameLayer(generateSecondaryLayer(primary, extra), plainLayer(primary, extra));
    }
  });

  it("has nothing to label or fill on an empty sprite", () => {
    const empty = { width: 0, height: 0, data: new Uint8ClampedArray(0) };
    expect(classifySecondaryRegions(empty)).toHaveLength(0);
    expect(generateSecondaryLayer({ pixels: empty, offset: { x: 0, y: 0 } }, null)).toBeNull();
  });
});
