/**
 * Compares the generated secondary with hand-made ones on real icons.
 *
 * The icons bundled for the Glow Maker preview are always checked. `TM_PERF_PACKS_DIR` adds
 * downloaded packs, which are not part of the repo: it names a folder with one sub-folder per
 * pack, like the Rust pack benchmarks (docs/processes/performance-benchmarks.md). The packs are
 * only read. `TM_SECONDARY_SHEETS` sets how many sheets per pack are checked.
 */
import fs from "node:fs";
import path from "node:path";
import { inflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import {
  generateSecondaryLayer,
  type SecondaryPixels,
  type SecondarySourceLayer,
} from "./iconEditorGeneratedSecondary";

const PACKS_DIR = process.env.TM_PERF_PACKS_DIR ?? "";
const SHEETS_PER_PACK = Number(process.env.TM_SECONDARY_SHEETS ?? 40);
const ICON_SHEET = /^(player|ship|bird|dart|robot|spider|swing|jetpack)_.*\.plist$/;
const CHANNELS_BY_COLOR_TYPE: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };

const bundled = {
  name: "bundled preview icons",
  sheets: iconSheets("src-tauri/resources/preview-icons"),
};
const packs =
  PACKS_DIR && fs.existsSync(PACKS_DIR)
    ? fs
        .readdirSync(PACKS_DIR, { withFileTypes: true })
        .filter((entry) => entry.isDirectory() && !entry.name.startsWith("_"))
        .map((entry) => ({ name: entry.name, sheets: iconSheets(path.join(PACKS_DIR, entry.name)) }))
        .filter((pack) => pack.sheets.length > 0)
    : [];

function iconSheets(packDir: string): string[] {
  return fs
    .readdirSync(packDir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && ICON_SHEET.test(entry.name))
    .map((entry) => path.join(entry.parentPath, entry.name))
    .filter((plist) => fs.existsSync(plist.replace(/\.plist$/, ".png")))
    .sort();
}

/** 8-bit, non-interlaced PNGs, which is what icon atlases are. */
function decodePng(file: Buffer): SecondaryPixels {
  const chunks: Record<string, Buffer[]> = {};
  for (let at = 8; at < file.length; ) {
    const length = file.readUInt32BE(at);
    (chunks[file.toString("latin1", at + 4, at + 8)] ??= []).push(
      file.subarray(at + 8, at + 8 + length),
    );
    at += length + 12;
  }
  const header = chunks.IHDR[0];
  const [width, height] = [header.readUInt32BE(0), header.readUInt32BE(4)];
  const channels = CHANNELS_BY_COLOR_TYPE[header[9]];
  if (header[8] !== 8 || header[12] !== 0) {
    throw new Error("unsupported PNG");
  }
  const stride = width * channels;
  const raw = inflateSync(Buffer.concat(chunks.IDAT));
  const lines = Buffer.alloc(stride * height);
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    const filter = raw[y * (stride + 1)];
    for (let x = 0; x < stride; x += 1) {
      const at = y * stride + x;
      const a = x >= channels ? lines[at - channels] : 0;
      const b = y > 0 ? lines[at - stride] : 0;
      const c = x >= channels && y > 0 ? lines[at - stride - channels] : 0;
      const [pa, pb, pc] = [Math.abs(b - c), Math.abs(a - c), Math.abs(a + b - 2 * c)];
      const paeth = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      lines[at] = raw[y * (stride + 1) + 1 + x] + [0, a, b, (a + b) >> 1, paeth][filter];
    }
    for (let x = 0; x < width; x += 1) {
      const pixel = lines.subarray(y * stride + x * channels, y * stride + (x + 1) * channels);
      const [first, second] = pixel;
      const grey = [first, first, first];
      const rgba = {
        0: [...grey, 255],
        2: [...pixel, 255],
        3: [...(chunks.PLTE?.[0].subarray(first * 3, first * 3 + 3) ?? []), chunks.tRNS?.[0][first] ?? 255],
        4: [...grey, second],
        6: [...pixel],
      }[header[9]];
      data.set(rgba ?? [], (y * width + x) * 4);
    }
  }
  return { width, height, data };
}

const numbers = (text = ""): number[] => (text.match(/-?\d+(\.\d+)?/g) ?? []).map(Number);

/**
 * Every sprite of a sheet, trimmed the way the Icon Editor trims it. Frames with an unreadable
 * offset or source size are left out, as the app does (`frame_matches_icon_plist_format`).
 */
function readSprites(plistPath: string): Map<string, SecondarySourceLayer> {
  const xml = fs.readFileSync(plistPath, "utf8");
  const atlas = decodePng(fs.readFileSync(plistPath.replace(/\.plist$/, ".png")));
  const sprites = new Map<string, SecondarySourceLayer>();
  for (const [, name, body] of xml.matchAll(/<key>([^<]+\.png)<\/key>\s*<dict>([\s\S]*?)<\/dict>/g)) {
    const field = (key: string, absent = "") =>
      numbers(new RegExp(`<key>${key}</key>\\s*<string>([^<]*)<`).exec(body)?.[1] ?? absent);
    const [left, top] = field("textureRect");
    const [width, height] = field("spriteSize");
    const offset = field("spriteOffset", "{0,0}");
    if (offset.length !== 2 || field("spriteSourceSize", "{0,0}").length !== 2) {
      continue;
    }
    const [offsetX, offsetY] = offset;
    const rotated = /<key>textureRotated<\/key>\s*<true/.test(body);
    const alphaRows: number[] = [];
    const alphaColumns: number[] = [];
    const pixelAt = (x: number, y: number): Uint8ClampedArray => {
      const atlasX = left + (rotated ? height - 1 - y : x);
      const atlasY = top + (rotated ? x : y);
      const at = (atlasY * atlas.width + atlasX) * 4;
      return atlasX < atlas.width && atlasY < atlas.height
        ? atlas.data.subarray(at, at + 4)
        : new Uint8ClampedArray(4);
    };
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        if (pixelAt(x, y)[3] > 0) {
          alphaRows.push(y);
          alphaColumns.push(x);
        }
      }
    }
    if (alphaRows.length === 0) {
      continue;
    }
    const minX = alphaColumns.reduce((low, value) => Math.min(low, value));
    const maxX = alphaColumns.reduce((high, value) => Math.max(high, value));
    const [minY, maxY] = [alphaRows[0], alphaRows[alphaRows.length - 1]];
    const pixels = {
      width: maxX - minX + 1,
      height: maxY - minY + 1,
      data: new Uint8ClampedArray((maxX - minX + 1) * (maxY - minY + 1) * 4),
    };
    for (let y = minY; y <= maxY; y += 1) {
      for (let x = minX; x <= maxX; x += 1) {
        pixels.data.set(pixelAt(x, y), ((y - minY) * pixels.width + x - minX) * 4);
      }
    }
    sprites.set(name, {
      pixels,
      offset: {
        x: offsetX + (minX - (width - 1 - maxX)) / 2,
        y: offsetY - (minY - (height - 1 - maxY)) / 2,
      },
    });
  }
  return sprites;
}

type Comparison = {
  /** Broken promises, in pixels. See `compare`. */
  broken: { outside: number; missingStroke: number; behindArt: number };
  /** See-through pixels where the artist's color 2 shows, and how many of them are filled. */
  shown: number;
  shownFilled: number;
  /** Pixels in both sprites and in at least one of them. */
  shared: number;
  total: number;
};

/**
 * Compares the generated sprite with the icon and the artist's secondary, lined up by their plist
 * offsets. The outside comes from a flood fill of its own, not from the generator.
 *
 * `outside` counts filled see-through pixels that are open to the outside.
 * `missingStroke` counts empty pixels of the artwork right beside a filled see-through pixel, which
 * is where the background would show when the icon is drawn scaled.
 * `behindArt` counts filled pixels further than one pixel behind fully opaque artwork.
 */
function compare(
  primary: SecondarySourceLayer,
  extra: SecondarySourceLayer | null,
  real: SecondarySourceLayer | null,
  generated: SecondarySourceLayer | null,
): Comparison {
  const reach = (layer: SecondarySourceLayer | null): number =>
    layer
      ? Math.max(
          layer.pixels.width + Math.abs(layer.offset.x - primary.offset.x),
          layer.pixels.height + Math.abs(layer.offset.y - primary.offset.y),
        )
      : 0;
  const margin = 2 + Math.ceil(Math.max(reach(extra), reach(real)));
  const width = primary.pixels.width + margin * 2;
  const height = primary.pixels.height + margin * 2;
  /** The layer's alpha on a shared canvas with the primary in the middle. */
  const place = (layer: SecondarySourceLayer | null): Uint8ClampedArray => {
    const placed = new Uint8ClampedArray(width * height);
    if (layer) {
      const { pixels, offset } = layer;
      const left = Math.round(offset.x - primary.offset.x + (primary.pixels.width - pixels.width) / 2);
      const top = Math.round(primary.offset.y - offset.y + (primary.pixels.height - pixels.height) / 2);
      for (let y = 0; y < pixels.height; y += 1) {
        for (let x = 0; x < pixels.width; x += 1) {
          placed[(y + top + margin) * width + x + left + margin] =
            pixels.data[(y * pixels.width + x) * 4 + 3];
        }
      }
    }
    return placed;
  };
  const [below, above, artist, white] = [primary, extra, real, generated].map(place);
  const alpha = below.map((value, index) => above[index] + value * (1 - above[index] / 255));
  const isSolid = (index: number): boolean => alpha[index] >= 230;
  const isSeeThrough = (index: number): boolean => alpha[index] < 96;
  const isFilled = (index: number): boolean => white[index] > 0;
  const sides = (index: number): number[] =>
    [index - 1, index + 1, index - width, index + width].filter(
      (next) => next >= 0 && next < alpha.length,
    );
  const reached = new Uint8Array(alpha.length);
  const pending = [0];
  reached[0] = 1;
  while (pending.length > 0) {
    for (const next of sides(pending.pop()!)) {
      if (!reached[next] && isSeeThrough(next)) {
        reached[next] = 1;
        pending.push(next);
      }
    }
  }
  const result: Comparison = {
    broken: { outside: 0, missingStroke: 0, behindArt: 0 },
    shown: 0,
    shownFilled: 0,
    shared: 0,
    total: 0,
  };
  for (let index = 0; index < alpha.length; index += 1) {
    const inArtist = artist[index] >= 128;
    result.shared += inArtist && isFilled(index) ? 1 : 0;
    result.total += inArtist || isFilled(index) ? 1 : 0;
    if (inArtist && isSeeThrough(index) && !reached[index]) {
      result.shown += 1;
      result.shownFilled += isFilled(index) ? 1 : 0;
    }
    if (isFilled(index)) {
      const around = [-width, 0, width].flatMap((row) => [-1, 0, 1].map((side) => index + row + side));
      if (isSeeThrough(index)) {
        result.broken.outside += reached[index];
        result.broken.missingStroke += around.filter((next) => isSolid(next) && !isFilled(next)).length;
      } else if (around.every((next) => alpha[next] > 254)) {
        result.broken.behindArt += 1;
      }
    }
  }
  return result;
}

describe("generated secondary next to the artist's own", () => {
  it.each([bundled, ...packs])("matches on real icons: $name", ({ sheets }) => {
    const step = Math.max(1, Math.ceil(sheets.length / SHEETS_PER_PACK));
    const failures: string[] = [];
    const shapes: number[] = [];
    let [shown, shownFilled] = [0, 0];
    for (const sheet of sheets.filter((_, index) => index % step === 0)) {
      const sprites = readSprites(sheet);
      for (const [name, primary] of sprites) {
        const stem = /^(.+_\d+)_001\.png$/.exec(name)?.[1];
        // `_2` and `_3` are the secondary and the capsule of another sprite, not components.
        if (!stem || (/_[23]$/.test(stem) && sprites.has(`${stem.slice(0, -2)}_001.png`))) {
          continue;
        }
        const extra = sprites.get(`${stem}_extra_001.png`) ?? null;
        const real = sprites.get(`${stem}_2_001.png`) ?? null;
        const result = compare(primary, extra, real, generateSecondaryLayer(primary, extra));
        if (Object.values(result.broken).some((count) => count > 0)) {
          failures.push(`${sheet} ${name} ${JSON.stringify(result.broken)}`);
        }
        shown += result.shown;
        shownFilled += result.shownFilled;
        if (result.shown > 0) {
          shapes.push(result.shared / result.total);
        }
      }
    }
    const shape = shapes.reduce((sum, value) => sum + value, 0) / shapes.length;
    console.info(
      `${shapes.length} components, ${((100 * shownFilled) / shown).toFixed(2)}% of the visible color 2 covered, ` +
        `${(100 * shape).toFixed(1)}% same shape, ${failures.length} with problems`,
    );
    expect(failures).toEqual([]);
    expect(shown).toBeGreaterThan(0);
    // Artists also paint a few details that cannot be told from the other sprites.
    expect(shownFilled / shown).toBeGreaterThan(0.99);
    // Some packs, the bundled icons too, continue the secondary behind color 1, where it is hidden.
    expect(shape).toBeGreaterThan(0.4);
  }, 600_000);
});
