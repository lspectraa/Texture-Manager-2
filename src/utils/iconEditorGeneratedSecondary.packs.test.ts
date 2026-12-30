/**
 * Checks the generated secondary on real icons, which are not part of the repo.
 *
 * `TM_PERF_PACKS_DIR` names a folder with one sub-folder per pack, like the Rust pack benchmarks
 * (docs/processes/performance-benchmarks.md). Without it (CI, other machines) nothing runs. The
 * packs are only read. `TM_SECONDARY_SHEETS` sets how many sheets per pack are checked.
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

/**
 * Compares the generated sprite with the icon, using plist offsets and a flood fill of its own.
 * `outside` counts filled pixels that are not enclosed by the icon or touch the outside.
 * `gaps` counts unfilled pixels inside the outline: holes, and solid artwork that is not dark.
 * `seams` counts solid pixels beside a filled hole that could hide the fill but do not.
 * `fringes` counts filled outline pixels that touch the outside, diagonals included.
 */
function measure(
  primary: SecondarySourceLayer,
  extra: SecondarySourceLayer | null,
  generated: SecondarySourceLayer | null,
): { filled: number; outside: number; gaps: number; seams: number; fringes: number } {
  const margin = 2 + (extra ? Math.max(extra.pixels.width, extra.pixels.height) : 0);
  const width = primary.pixels.width + margin * 2;
  const height = primary.pixels.height + margin * 2;
  /** The layer's pixels on a shared canvas with the primary in the middle. */
  const place = (layer: SecondarySourceLayer | null): Uint8ClampedArray => {
    const placed = new Uint8ClampedArray(width * height * 4);
    if (layer) {
      const { pixels, offset } = layer;
      const left = Math.round(offset.x - primary.offset.x + (primary.pixels.width - pixels.width) / 2);
      const top = Math.round(primary.offset.y - offset.y + (primary.pixels.height - pixels.height) / 2);
      for (let y = 0; y < pixels.height; y += 1) {
        const row = pixels.data.subarray(y * pixels.width * 4, (y + 1) * pixels.width * 4);
        placed.set(row, ((y + top + margin) * width + left + margin) * 4);
      }
    }
    return placed;
  };
  const [below, above, white] = [place(primary), place(extra), place(generated)];
  const alpha = new Uint8ClampedArray(width * height);
  const light = new Uint8Array(width * height);
  const brightness = (data: Uint8ClampedArray, at: number): number =>
    Math.max(data[at], data[at + 1], data[at + 2]);
  for (let index = 0; index < alpha.length; index += 1) {
    const at = index * 4;
    const cover = above[at + 3] / 255;
    alpha[index] = above[at + 3] + below[at + 3] * (1 - cover);
    light[index] = brightness(above, at) * cover + brightness(below, at) * (1 - cover);
  }
  const isSolid = (index: number): boolean => alpha[index] >= 230;
  const isSeeThrough = (index: number): boolean => alpha[index] < 96;
  const reached = new Uint8Array(alpha.length);
  const pending = [0];
  reached[0] = 1;
  const sides = (index: number): number[] =>
    [index - 1, index + 1, index - width, index + width].filter((next) => next >= 0 && next < alpha.length);
  while (pending.length > 0) {
    for (const next of sides(pending.pop()!)) {
      if (!reached[next] && isSeeThrough(next)) {
        reached[next] = 1;
        pending.push(next);
      }
    }
  }
  const around = (index: number): number[] => [
    ...sides(index),
    ...[index - width - 1, index - width + 1, index + width - 1, index + width + 1].filter(
      (next) => next >= 0 && next < alpha.length,
    ),
  ];
  const isFilled = (index: number): boolean => white[index * 4 + 3] > 0;
  const result = { filled: 0, outside: 0, gaps: 0, seams: 0, fringes: 0 };
  for (let index = 0; index < alpha.length; index += 1) {
    if (isSolid(index)) {
      const near = around(index);
      if (isFilled(index)) {
        result.fringes += light[index] <= 40 && near.some((next) => reached[next]) ? 1 : 0;
      } else if (
        near.every((next) => isSolid(next) || isFilled(next)) &&
        near.some((next) => isSeeThrough(next))
      ) {
        result.seams += 1;
      }
    }
    if (isFilled(index)) {
      result.filled += 1;
      if (reached[index] || sides(index).some((next) => reached[next])) {
        result.outside += 1;
      }
    } else if (!reached[index] && isSeeThrough(index)) {
      // Lone soft pixels are grain in smoke or shadows, not a hole in the artwork.
      const isHole = sides(index).some((next) => isSeeThrough(next) || isSolid(next));
      result.gaps += isHole ? 1 : 0;
    } else if (light[index] > 128 && isSolid(index) && sides(index).every(isSolid)) {
      result.gaps += 1;
    }
  }
  return result;
}

describe.skipIf(packs.length === 0)("generated secondary on real icons", () => {
  it.each(packs)("stays inside and leaves no gaps or seams: $name", ({ sheets }) => {
    const step = Math.max(1, Math.ceil(sheets.length / SHEETS_PER_PACK));
    const failures: string[] = [];
    let icons = 0;
    let filled = 0;
    for (const sheet of sheets.filter((_, index) => index % step === 0)) {
      const sprites = readSprites(sheet);
      for (const [name, primary] of sprites) {
        const stem = /^(.+_\d+)_001\.png$/.exec(name)?.[1];
        if (!stem) {
          continue;
        }
        const extra = sprites.get(`${stem}_extra_001.png`) ?? null;
        const result = measure(primary, extra, generateSecondaryLayer(primary, extra));
        icons += 1;
        filled += result.filled;
        if (result.outside + result.gaps + result.seams + result.fringes > 0) {
          failures.push(`${path.relative(PACKS_DIR, sheet)} ${name} ${JSON.stringify(result)}`);
        }
      }
    }
    console.info(`${icons} sprites, ${filled} pixels filled, ${failures.length} with problems`);
    expect(failures).toEqual([]);
    expect(filled).toBeGreaterThan(0);
  }, 600_000);
});

describe.runIf(packs.length === 0)("generated secondary on real icons", () => {
  it.skip("needs TM_PERF_PACKS_DIR", () => undefined);
});
