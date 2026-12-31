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

/** Labels of the working grid: the three of `SECONDARY_REGION`, and two of its own. */
const OUTSIDE = SECONDARY_REGION.outside;
const COVERED = SECONDARY_REGION.covered;
const OPEN = SECONDARY_REGION.open;
/** One pixel all around the sprite that nothing enters, so no step has to check for an edge. */
const RIM = 3;
/** See-through and not looked at yet. None is left once the enclosed regions are found. */
const SOFT = 4;

/** What the labelling works in, for a grid of up to `regions.length` pixels. */
type WorkingMemory = {
  regions: Uint8Array;
  alpha: Uint8Array;
  /** 1 where color 1 art that hides the secondary lets a little color 2 through. */
  fades: Uint8Array;
  /** The see-through pixels in reading order. */
  soft: Int32Array;
  /** Pixels a step has marked and still has to go on from. A step marks each at most once. */
  queue: Int32Array;
};

/** Grids up to this size keep their working memory for the next icon: 1024 by 1024 pixels. */
const KEPT_GRID_PIXELS_MAX = 1 << 20;
let keptMemory: WorkingMemory | null = null;

/**
 * Working memory for a grid of `size` pixels. Getting fresh memory for every icon takes longer
 * than labelling a small one, so that of the last icon is used again when it is large enough.
 * Nothing in it is read before it is written.
 */
function workingMemory(size: number): WorkingMemory {
  if (keptMemory && keptMemory.regions.length >= size) {
    return keptMemory;
  }
  const memory = {
    regions: new Uint8Array(size),
    alpha: new Uint8Array(size),
    fades: new Uint8Array(size),
    soft: new Int32Array(size),
    queue: new Int32Array(size),
  };
  if (size <= KEPT_GRID_PIXELS_MAX) {
    keptMemory = memory;
  }
  return memory;
}

/** The regions of an icon on a grid that is one pixel larger on every side. */
type PaddedRegions = {
  /** `width + 2` values per row; the rim holds `RIM`. Only valid until the next icon is labelled. */
  regions: Uint8Array;
  stride: number;
  /** Every open pixel, as runs along a row: the first and the last pixel of each, in turn. */
  openRuns: number[];
};

/**
 * Labels every pixel of the visible icon artwork, on a grid with a rim.
 *
 * Most of an icon is opaque artwork that no rule changes. Each pixel is read once; after that the
 * work follows the see-through pixels, and the open ones are kept as runs for the fill.
 *
 * Every step asks which pixels can be reached from some others, so the order pixels are visited
 * in does not change the answer. Only the order the enclosed regions are found in does: a speck
 * that is given back to the outside counts as outside for the regions after it. That order is
 * the reading order of each region's first pixel.
 */
function classifyWithRim({ width, height, data }: SecondaryPixels): PaddedRegions {
  const stride = width + 2;
  const size = stride * (height + 2);
  const { regions, alpha, fades, soft, queue } = workingMemory(size);
  regions.fill(COVERED, 0, size);
  regions.fill(RIM, 0, stride);
  regions.fill(RIM, size - stride, size);
  for (let row = stride; row < size - stride; row += stride) {
    regions[row] = RIM;
    regions[row + stride - 1] = RIM;
  }
  // The rim is opaque, which never lowers the smallest alpha beside a region.
  alpha.fill(255, 0, size);
  fades.fill(0, 0, size);
  let seeThrough = 0;
  // Pixels that are nearly opaque are rare. They are noted at the far end of the list and looked
  // at afterwards, which keeps the loop every pixel goes through short.
  let nearlyOpaque = size;
  for (let y = 0, from = 3; y < height; y += 1) {
    const end = (y + 1) * stride + 1 + width;
    for (let to = end - width; to < end; to += 1, from += 4) {
      const value = data[from];
      if (value === 255) {
        continue;
      }
      alpha[to] = value;
      if (value < OPAQUE_ALPHA_MIN) {
        regions[to] = SOFT;
        soft[seeThrough] = to;
        seeThrough += 1;
      } else {
        nearlyOpaque -= 1;
        soft[nearlyOpaque] = to;
      }
    }
  }
  let fading = 0;
  for (let nth = nearlyOpaque; nth < size; nth += 1) {
    const to = soft[nth];
    const y = Math.floor(to / stride) - 1;
    const from = (y * width + to - (y + 1) * stride - 1) * 4;
    if (
      data[from] > OUTLINE_CHANNEL_MAX ||
      data[from + 1] > OUTLINE_CHANNEL_MAX ||
      data[from + 2] > OUTLINE_CHANNEL_MAX
    ) {
      fades[to] = 1;
      fading += 1;
    }
  }
  const openRuns: number[] = [];
  if (seeThrough === 0) {
    return { regions, stride, openRuns };
  }
  const firstRow = stride + 1;
  const lastRow = height * stride + 1;
  let tail = 0;

  // Seep in from the sprite edges. Moving only sideways and up or down keeps a one-pixel
  // diagonal line watertight. Once on a semi-transparent pixel, only move towards more opaque
  // ones: that takes the soft outer edge of the outline but stops at its ridge.
  for (let x = 0; x < width; x += 1) {
    // The top row, then the bottom row.
    for (let index = firstRow + x, row = 0; row < 2; index = lastRow + x, row += 1) {
      if (regions[index] === SOFT) {
        regions[index] = OUTSIDE;
        queue[tail] = index;
        tail += 1;
      }
    }
  }
  for (let left = firstRow; left <= lastRow; left += stride) {
    // The left column, then the right column.
    for (let index = left, column = 0; column < 2; index = left + width - 1, column += 1) {
      if (regions[index] === SOFT) {
        regions[index] = OUTSIDE;
        queue[tail] = index;
        tail += 1;
      }
    }
  }
  // Below the wall, a pixel is entered from any pixel below the wall; above it, from any pixel
  // that is no more opaque. `SOFT` already says that it is not opaque.
  for (let head = 0; head < tail; head += 1) {
    const from = queue[head];
    const fromAlpha = alpha[from];
    const belowWall = fromAlpha < WALL_ALPHA_MIN;
    let to = from - 1;
    if (regions[to] === SOFT && (belowWall || alpha[to] >= fromAlpha)) {
      regions[to] = OUTSIDE;
      queue[tail] = to;
      tail += 1;
    }
    to = from + 1;
    if (regions[to] === SOFT && (belowWall || alpha[to] >= fromAlpha)) {
      regions[to] = OUTSIDE;
      queue[tail] = to;
      tail += 1;
    }
    to = from - stride;
    if (regions[to] === SOFT && (belowWall || alpha[to] >= fromAlpha)) {
      regions[to] = OUTSIDE;
      queue[tail] = to;
      tail += 1;
    }
    to = from + stride;
    if (regions[to] === SOFT && (belowWall || alpha[to] >= fromAlpha)) {
      regions[to] = OUTSIDE;
      queue[tail] = to;
      tail += 1;
    }
  }

  // What is still see-through is enclosed. Corners count as connected here, so that a skipped
  // speck never sits right beside a filled pixel.
  let unplaced = seeThrough - tail;
  const seeds: number[] = [];
  for (let nth = 0; unplaced > 0; nth += 1) {
    const start = soft[nth];
    if (regions[start] !== SOFT) {
      continue;
    }
    // Pixel by pixel while the region may still be a speck: what it touches decides about it.
    tail = 0;
    regions[start] = OPEN;
    queue[tail] = start;
    tail += 1;
    let touchesOutside = false;
    let clearest = 255;
    let beside = 255;
    let head = 0;
    for (; head < tail && tail < OPEN_REGION_MIN_PIXELS; head += 1) {
      const at = queue[head];
      if (alpha[at] < clearest) {
        clearest = alpha[at];
      }
      // Left, right, up, down.
      for (let next = at - 1, side = 0; side < 4; side += 1) {
        const region = regions[next];
        if (region === SOFT) {
          regions[next] = OPEN;
          queue[tail] = next;
          tail += 1;
        } else if (region !== OPEN) {
          if (region === OUTSIDE) {
            touchesOutside = true;
          }
          if (alpha[next] < beside) {
            beside = alpha[next];
          }
        }
        next = side === 0 ? at + 1 : side === 1 ? at - stride : at + stride;
      }
      // The four corners.
      for (let next = at - stride - 1, corner = 0; corner < 4; corner += 1) {
        if (regions[next] === SOFT) {
          regions[next] = OPEN;
          queue[tail] = next;
          tail += 1;
        }
        next = corner === 0 ? at - stride + 1 : corner === 1 ? at + stride - 1 : at + stride + 1;
      }
    }
    unplaced -= tail;
    if (tail < OPEN_REGION_MIN_PIXELS) {
      // The whole region, with everything it touches seen.
      if (touchesOutside && beside - clearest < TINY_HOLE_CONTRAST_MIN) {
        for (let member = 0; member < tail; member += 1) {
          regions[queue[member]] = OUTSIDE;
        }
        continue;
      }
    }
    for (let member = 0; member < tail; member += 1) {
      openRuns.push(queue[member], queue[member]);
    }
    // A region this large stays open whatever it touches, so the rest of it is taken a run of
    // pixels at a time. It goes on from the pixels whose neighbors were not looked at yet.
    for (; head < tail; head += 1) {
      const at = queue[head];
      for (let row = at - stride; row <= at + stride; row += stride) {
        for (let next = row - 1; next <= row + 1; next += 1) {
          if (regions[next] === SOFT) {
            seeds.push(next);
          }
        }
      }
    }
    while (seeds.length > 0) {
      const seed = seeds.pop() as number;
      if (regions[seed] !== SOFT) {
        continue;
      }
      let first = seed;
      while (regions[first - 1] === SOFT) {
        first -= 1;
      }
      let last = seed;
      while (regions[last + 1] === SOFT) {
        last += 1;
      }
      for (let index = first; index <= last; index += 1) {
        regions[index] = OPEN;
      }
      openRuns.push(first, last);
      unplaced -= last - first + 1;
      // One seed for every stretch of see-through pixels that touches the run from above or
      // below, corners included.
      for (let row = -stride; row <= stride; row += 2 * stride) {
        const end = last + 1 + row;
        for (let next = first - 1 + row; next <= end; next += 1) {
          if (regions[next] === SOFT) {
            seeds.push(next);
            do {
              next += 1;
            } while (next <= end && regions[next] === SOFT);
          }
        }
      }
    }
  }
  if (openRuns.length === 0) {
    return { regions, stride, openRuns };
  }

  // Two rules about the pixels right beside an open one, looked at together:
  //
  // Color 1 art that fades into a hole lets a little color 2 through until it is fully opaque.
  // Follow it that far, or the fill ends in a visible edge. Dark pixels are the soft edge of the
  // outline, where the stroke is enough.
  //
  // Where an outline is soft all the way through, the seeping stopped on its ridge. The ridge is
  // the outline there, not the outside.
  //
  // The first only opens pixels that hide the secondary, the second only covers pixels of the
  // outside, so neither changes what the other finds.
  tail = 0;
  const besideOpen = (index: number): void => {
    const region = regions[index];
    if (region === COVERED) {
      if (fades[index] === 1) {
        regions[index] = OPEN;
        queue[tail] = index;
        tail += 1;
      }
    } else if (region === OUTSIDE && alpha[index] >= WALL_ALPHA_MIN) {
      regions[index] = COVERED;
    }
  };
  for (let run = 0, runs = openRuns.length; run < runs; run += 2) {
    const first = openRuns[run];
    const last = openRuns[run + 1];
    besideOpen(first - 1);
    besideOpen(last + 1);
    for (let index = first; index <= last; index += 1) {
      besideOpen(index - stride);
      besideOpen(index + stride);
    }
  }
  for (let head = 0; head < tail; head += 1) {
    const at = queue[head];
    openRuns.push(at, at);
    besideOpen(at - 1);
    besideOpen(at + 1);
    besideOpen(at - stride);
    besideOpen(at + stride);
  }
  return { regions, stride, openRuns };
}

/** Labels every pixel of the visible icon artwork with a `SECONDARY_REGION`. */
export function classifySecondaryRegions(icon: SecondaryPixels): Uint8Array {
  const { width, height } = icon;
  const labels = new Uint8Array(width * height);
  if (labels.length === 0) {
    return labels;
  }
  const { regions, stride } = classifyWithRim(icon);
  for (let y = 0; y < height; y += 1) {
    const row = (y + 1) * stride + 1;
    labels.set(regions.subarray(row, row + width), y * width);
  }
  return labels;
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
      // The two commonest cases need no arithmetic, and come out as the blend below would: an
      // empty pixel of the extra sprite changes nothing, an opaque one takes the place.
      const topByte = top.data[from + 3];
      if (topByte === 0) {
        continue;
      }
      if (topByte === 255) {
        data[to] = top.data[from];
        data[to + 1] = top.data[from + 1];
        data[to + 2] = top.data[from + 2];
        data[to + 3] = 255;
        continue;
      }
      const topAlpha = topByte / 255;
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
  if (width * height === 0) {
    return null;
  }
  const { regions, stride, openRuns } = classifyWithRim(source.pixels);
  if (openRuns.length === 0) {
    return null;
  }
  const data = new Uint8ClampedArray(width * height * 4);
  // One write per pixel: all four channels are 255.
  const white = new Uint32Array(data.buffer);
  for (let run = 0; run < openRuns.length; run += 2) {
    const first = openRuns[run];
    const last = openRuns[run + 1];
    // From a pixel of the grid with the rim to the same pixel of the sprite.
    const shift =
      (Math.floor(first / stride) - 1) * width - (Math.floor(first / stride) * stride + 1);
    for (let index = first; index <= last; index += 1) {
      white[index + shift] = 0xffffffff;
    }
    // Around the run, whatever is not outside the icon. An open pixel there is in a run too.
    if (regions[first - 1] === COVERED) {
      white[first - 1 + shift] = 0xffffffff;
    }
    if (regions[last + 1] === COVERED) {
      white[last + 1 + shift] = 0xffffffff;
    }
    for (let index = first - 1; index <= last + 1; index += 1) {
      if (regions[index - stride] === COVERED) {
        white[index + shift - width] = 0xffffffff;
      }
      if (regions[index + stride] === COVERED) {
        white[index + shift + width] = 0xffffffff;
      }
    }
  }
  return { pixels: { width, height, data }, offset: source.offset };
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
