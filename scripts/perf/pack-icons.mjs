// Reads icon sheets for the benchmarks: generated ones, and real ones from a folder of packs that
// is not part of the repo. Nothing is written. See docs/processes/performance-benchmarks.md.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { deflateSync, inflateSync } from "node:zlib";

const ICON_SHEET = /^(player|ship|bird|dart|robot|spider|swing|jetpack)_.*\.plist$/;
const CHANNELS_BY_COLOR_TYPE = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };

function crc32(bytes) {
  let crc = ~0;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
  }
  return ~crc >>> 0;
}

function pngChunk(type, data) {
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), body.length + 4);
  return out;
}

/** RGBA pixels as a PNG data URL. */
export function pngDataUrl({ width, height, data }) {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y += 1) {
    raw.set(data.subarray(y * width * 4, (y + 1) * width * 4), y * (width * 4 + 1) + 1);
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 6, 0, 0, 0], 8);
  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", header),
    pngChunk("IDAT", deflateSync(raw)),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
  return `data:image/png;base64,${png.toString("base64")}`;
}

/** 8-bit, non-interlaced PNGs, which is what icon atlases are. */
export function decodePng(file) {
  const chunks = {};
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
      const at = (y * width + x) * 4;
      switch (header[9]) {
        case 0:
          data.set([first, first, first, 255], at);
          break;
        case 2:
          data.set([pixel[0], pixel[1], pixel[2], 255], at);
          break;
        case 3:
          data.set(
            [
              ...(chunks.PLTE?.[0].subarray(first * 3, first * 3 + 3) ?? [0, 0, 0]),
              chunks.tRNS?.[0][first] ?? 255,
            ],
            at,
          );
          break;
        case 4:
          data.set([first, first, first, second], at);
          break;
        default:
          data.set(pixel, at);
      }
    }
  }
  return { width, height, data };
}

const numbers = (text = "") => (text.match(/-?\d+(\.\d+)?/g) ?? []).map(Number);

/**
 * The frames of an icon sheet as the Icon Editor gets them from the engine: the frame record of
 * the plist and the frame's pixels, turned upright. Frames with an unreadable offset or source
 * size are left out, as the app does.
 */
export function readSheetFrames(plistPath) {
  const xml = readFileSync(plistPath, "utf8");
  const atlas = decodePng(readFileSync(plistPath.replace(/\.plist$/, ".png")));
  const frames = [];
  for (const [, name, body] of xml.matchAll(/<key>([^<]+\.png)<\/key>\s*<dict>([\s\S]*?)<\/dict>/g)) {
    const field = (key, absent = "") =>
      numbers(new RegExp(`<key>${key}</key>\\s*<string>([^<]*)<`).exec(body)?.[1] ?? absent);
    const [left, top] = field("textureRect");
    const [width, height] = field("spriteSize");
    const offset = field("spriteOffset", "{0,0}");
    const sourceSize = field("spriteSourceSize", "{0,0}");
    if (offset.length !== 2 || sourceSize.length !== 2 || !(width > 0) || !(height > 0)) {
      continue;
    }
    const rotated = /<key>textureRotated<\/key>\s*<true/.test(body);
    const data = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const atlasX = left + (rotated ? height - 1 - y : x);
        const atlasY = top + (rotated ? x : y);
        if (atlasX < atlas.width && atlasY < atlas.height) {
          const at = (atlasY * atlas.width + atlasX) * 4;
          data.set(atlas.data.subarray(at, at + 4), (y * width + x) * 4);
        }
      }
    }
    frames.push({
      name,
      pixels: { width, height, data },
      textureRect: { x: left, y: top, width, height },
      spriteSize: { width, height },
      spriteSourceSize: { width: sourceSize[0], height: sourceSize[1] },
      spriteOffset: { x: offset[0], y: offset[1] },
      textureRotated: rotated,
      atlasSize: { width: atlas.width, height: atlas.height },
    });
  }
  return frames;
}

/** A frame without its empty edges, with the offset that keeps it in place: a trimmed sprite. */
export function trimmedLayer({ pixels, spriteOffset }) {
  const { width, height, data } = pixels;
  let [minX, minY, maxX, maxY] = [width, height, -1, -1];
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (data[(y * width + x) * 4 + 3] > 0) {
        minX = Math.min(minX, x);
        maxX = Math.max(maxX, x);
        minY = Math.min(minY, y);
        maxY = y;
      }
    }
  }
  if (maxX < 0) {
    return null;
  }
  const trimmed = {
    width: maxX - minX + 1,
    height: maxY - minY + 1,
    data: new Uint8ClampedArray((maxX - minX + 1) * (maxY - minY + 1) * 4),
  };
  for (let y = minY; y <= maxY; y += 1) {
    trimmed.data.set(
      data.subarray((y * width + minX) * 4, (y * width + maxX + 1) * 4),
      (y - minY) * trimmed.width * 4,
    );
  }
  return {
    pixels: trimmed,
    offset: {
      x: spriteOffset.x + (minX - (width - 1 - maxX)) / 2,
      y: spriteOffset.y - (minY - (height - 1 - maxY)) / 2,
    },
  };
}

/** Every icon sheet below `dir` that has its PNG beside it, sorted. */
export function iconSheets(dir) {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && ICON_SHEET.test(entry.name))
    .map((entry) => join(entry.parentPath, entry.name))
    .filter((plist) => existsSync(plist.replace(/\.plist$/, ".png")))
    .sort();
}

/** The packs below `packsDir` that have icon sheets: one sub-folder per pack. */
export function packsWithIcons(packsDir) {
  if (!packsDir || !existsSync(packsDir)) {
    return [];
  }
  return readdirSync(packsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith("_"))
    .map((entry) => ({ name: entry.name, sheets: iconSheets(join(packsDir, entry.name)) }))
    .filter((pack) => pack.sheets.length > 0)
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** At most `limit` items, evenly spaced. */
export function spread(items, limit) {
  const step = Math.max(1, Math.ceil(items.length / limit));
  return items.filter((_, index) => index % step === 0);
}

/**
 * A generated icon of `size` pixels: a primary sprite with a dark outline, soft edges and two
 * see-through windows, an extra sprite with a highlight, and a secondary behind the windows.
 */
export function syntheticIcon(stem, size, seed) {
  let state = (seed * 2654435761) >>> 0 || 1;
  const random = () => {
    state ^= state << 13;
    state >>>= 0;
    state ^= state >>> 17;
    state ^= state << 5;
    state >>>= 0;
    return state / 2 ** 32;
  };
  const base = [random() * 160 + 80, random() * 160 + 80, random() * 160 + 80];
  const half = size / 2;
  const paint = (shade) => {
    const data = new Uint8ClampedArray(size * size * 4);
    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) {
        const [r, g, b, a] = shade(x + 0.5 - half, y + 0.5 - half);
        data.set([r, g, b, a], (y * size + x) * 4);
      }
    }
    return { width: size, height: size, data };
  };
  const soft = (distance) => Math.max(0, Math.min(1, distance)) * 255;
  const outline = Math.max(2, size / 24);
  // A rounded square with a window on each side of the middle.
  const body = (x, y) => half - 2 - Math.max(Math.abs(x), Math.abs(y)) - Math.hypot(x, y) / 9;
  const windows = (x, y) => Math.hypot(Math.abs(x) - half * 0.4, y + half * 0.15) - half * 0.22;
  const primary = paint((x, y) => {
    const inside = body(x, y);
    const hole = windows(x, y);
    const alpha = Math.min(soft(inside), soft(hole));
    const dark = inside < outline || hole < outline;
    const grain = random() * 6;
    return dark
      ? [12, 12, 16, alpha]
      : [base[0] + grain - y / 3, base[1] + grain - y / 3, base[2] + grain, alpha];
  });
  const extra = paint((x, y) => {
    const shine = half * 0.18 - Math.hypot(x + half * 0.45, y + half * 0.55);
    return [255, 255, 255, soft(shine) * 0.8];
  });
  const secondary = paint((x, y) => [255, 255, 255, soft(1 - windows(x, y) + outline)]);
  const glow = paint((x, y) => [255, 255, 255, soft(body(x, y) + outline)]);
  const layers = [
    [`${stem}_001.png`, primary],
    [`${stem}_2_001.png`, secondary],
    [`${stem}_extra_001.png`, extra],
    [`${stem}_glow_001.png`, glow],
  ];
  return layers.map(([name, pixels], index) => ({
    name,
    pixels,
    textureRect: { x: 2 + index * (size + 2), y: 2, width: size, height: size },
    spriteSize: { width: size, height: size },
    spriteSourceSize: { width: size, height: size },
    spriteOffset: { x: 0, y: 0 },
    textureRotated: false,
    atlasSize: { width: 4 * (size + 2) + 2, height: size + 4 },
  }));
}
