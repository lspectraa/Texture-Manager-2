/**
 * A stand-in for Font Maker's engine in a plain browser: every command of
 * `src-tauri/src/font_maker_commands.rs` answered in memory, for screenshots and for trying the
 * screen without the desktop app.
 *
 * Development only, and only behind `?fontMakerMock` (see `services/fontMakerDevMock.ts`). The
 * slots, the presets and the messages are the engine's. The list of installed fonts is made up
 * of fonts that are free to share, and the letters are drawn by the browser as SVG text with an
 * approximation of the layer effects. No font file and no art of the game is in here.
 */
import {
  MASS_FX_STYLE_DEFAULTS,
  defaultMassFxEffect,
  type MassFxEffect,
  type MassFxRgb,
  type MassFxStyle,
} from "../../domain/massFx";
import {
  FONT_MAKER_MAIN_SLOTS,
  FONT_MAKER_QUALITIES,
  findFontMakerFamily,
  fontMakerFileNames,
  fontMakerPlannedFiles,
  fontMakerSizeAt,
  nearestFontMakerStyle,
  type FontMakerConfig,
  type FontMakerEntry,
  type FontMakerFontChoice,
  type FontMakerFontReport,
  type FontMakerGenerateProgress,
  type FontMakerGenerateReport,
  type FontMakerGenerateRequest,
  type FontMakerInfo,
  type FontMakerInstalledFamily,
  type FontMakerKnownConfigs,
  type FontMakerPreset,
  type FontMakerPreviewReport,
  type FontMakerPreviewRequest,
  type FontMakerQuality,
  type FontMakerRecentConfig,
  type FontMakerSlotInfo,
  type FontMakerStoredConfig,
} from "../../domain/fontMaker";
import type { FontMakerDevMock } from "../../services/fontMakerDevMock";
import { fxReach, svgUrl, withFx, type Fx } from "../menuMakerMock/draw";

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const wait = (ms: number): Promise<void> => new Promise((done) => window.setTimeout(done, ms));
const QUALITY_FACTOR: Record<FontMakerQuality, number> = { sd: 0.25, hd: 0.5, uhd: 1 };
const HOME = "/home/you";
const CONFIG_EXTENSION = "tm2font";
const CONFIG_FOLDER = `${HOME}/.local/share/texture-manager/font-maker/configs`;
const OUTPUT_FOLDER = `${HOME}/.local/share/texture-manager/font-maker/output`;
const RECORD_FILE = "font-maker-provenance.json";
/** The largest page the game reads, and the engine's message when the letters need more. */
const MAX_PAGE = 4096;
const TOO_LARGE =
  "The characters do not fit on one page of 4096 x 4096 pixels, and the game reads one page per font. Make the font smaller, or use fewer or smaller effects.";
const NOT_INSTALLED = "this font is not installed on this computer: ";
/** A folder the stand-in says has files in it, to show what the engine answers then. */
export const FONT_MAKER_MOCK_FULL_FOLDER = `${HOME}/Packs/Old pack`;
/** What the file dialog answers: a config from another computer, with a font that is not here. */
export const FONT_MAKER_MOCK_PICKED_CONFIG = `${HOME}/Downloads/shared-fonts.${CONFIG_EXTENSION}`;

// ---- The fonts of the made-up computer --------------------------------------------------------

type MockFamily = FontMakerInstalledFamily & {
  /** The family has Latin letters only: a font of the game with more gets fewer characters. */
  latinOnly: boolean;
  /** What the browser falls back to when the family is not on the computer that shows the page. */
  generic: string;
};

const styles = (weights: number[], italics: boolean): { weight: number; italic: boolean }[] =>
  weights.flatMap((weight) => (italics ? [false, true] : [false]).map((italic) => ({ weight, italic })));

// Fonts under the SIL Open Font License or the DejaVu license: free to show in a screenshot.
const FAMILIES: MockFamily[] = [
  { name: "DejaVu Sans", styles: styles([400, 700], true), monospaced: false, file: "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", latinOnly: false, generic: "sans-serif" },
  { name: "DejaVu Sans Mono", styles: styles([400, 700], true), monospaced: true, file: "/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf", latinOnly: false, generic: "monospace" },
  { name: "DejaVu Serif", styles: styles([400, 700], true), monospaced: false, file: "/usr/share/fonts/truetype/dejavu/DejaVuSerif.ttf", latinOnly: false, generic: "serif" },
  { name: "Fredoka", styles: styles([300, 400, 500, 600, 700], false), monospaced: false, file: `${HOME}/.fonts/Fredoka[wdth,wght].ttf`, latinOnly: true, generic: "sans-serif" },
  { name: "Lilita One", styles: styles([400], false), monospaced: false, file: `${HOME}/.fonts/LilitaOne-Regular.ttf`, latinOnly: true, generic: "sans-serif" },
  { name: "Titan One", styles: styles([400], false), monospaced: false, file: `${HOME}/.fonts/TitanOne-Regular.ttf`, latinOnly: true, generic: "sans-serif" },
];

const publicFamily = ({ name, styles: all, monospaced, file }: MockFamily): FontMakerInstalledFamily => ({
  name,
  styles: all,
  monospaced,
  file,
});

// ---- The game's slots and the starter presets, as the engine has them --------------------------

/** How many characters each of `gjFont01` to `gjFont59` has in the game's own file. */
const LEVEL_FONT_CHARACTERS = [
  67, 83, 88, 89, 95, 93, 93, 93, 87, 69, 80, 96, 96, 70, 96, 70, 70, 96, 95, 96, 96, 96, 70, 96, 96, 96, 69, 70, 70,
  96, 70, 96, 70, 70, 96, 96, 70, 96, 96, 70, 96, 96, 96, 96, 96, 70, 70, 69, 70, 70, 96, 96, 70, 96, 96, 96, 96, 96,
  96,
];
const MAIN_CHARACTERS: Record<string, number> = { bigFont: 98, goldFont: 96, chatFont: 634 };
/** Entries of the game's own file that are a width and no picture (ids 30 and 127). */
const advanceOnly = (slot: string): number => (slot === "bigFont" || slot === "chatFont" ? 2 : 0);

const presetIdOf = (slot: string): string =>
  slot === "bigFont" ? "big" : slot === "goldFont" ? "gold" : slot === "chatFont" ? "chat" : "level";

const SLOTS: FontMakerSlotInfo[] = [
  ...FONT_MAKER_MAIN_SLOTS.map((slot) => ({
    slot,
    inNewSession: true,
    characters: MAIN_CHARACTERS[slot],
    preset: presetIdOf(slot),
  })),
  ...LEVEL_FONT_CHARACTERS.map((characters, index) => ({
    slot: `gjFont${String(index + 1).padStart(2, "0")}`,
    inNewSession: false,
    characters,
    preset: "level",
  })),
];

const BLACK: MassFxRgb = [0, 0, 0];
const WHITE: MassFxRgb = [255, 255, 255];
const GOLD_TOP: MassFxRgb = [253, 159, 10];
const GOLD_BOTTOM: MassFxRgb = [255, 227, 72];

const outline = (size: number): MassFxEffect => {
  const effect = defaultMassFxEffect("stroke");
  return effect.type === "stroke" ? { ...effect, size, position: "outside", color: BLACK } : effect;
};
/** How wide the blur of a preset's shadow is, in UHD pixels (as the engine's presets). */
const SHADOW_SOFT_EDGE = 4;
/**
 * The shadow of a preset: it grows by the outline's thickness first (`spread`), so that it shows
 * past the outline, and falls as far down as to the right.
 */
const shadow = (opacity: number, distance: number, outlineSize: number): MassFxEffect => {
  const effect = defaultMassFxEffect("dropShadow");
  const size = outlineSize + SHADOW_SOFT_EDGE;
  return effect.type === "dropShadow"
    ? {
        ...effect,
        blendMode: "normal",
        color: BLACK,
        opacity,
        angle: 135,
        useGlobalLight: false,
        distance,
        spread: Math.round((outlineSize * 100) / size),
        size,
      }
    : effect;
};
const goldGradient = (): MassFxEffect => {
  const effect = defaultMassFxEffect("gradientOverlay");
  if (effect.type !== "gradientOverlay") {
    return effect;
  }
  const stops = effect.fill.gradient.colorStops;
  const [first, last] = [stops[0], stops[stops.length - 1]];
  return {
    ...effect,
    fill: {
      ...effect.fill,
      angle: 90,
      alignWithLayer: true,
      gradient: {
        ...effect.fill.gradient,
        colorStops: [
          { ...first, location: 0, color: GOLD_BOTTOM },
          { ...last, location: 100, color: GOLD_TOP },
        ],
      },
    },
  };
};
const styleOf = (effects: MassFxEffect[]): MassFxStyle => ({ ...clone(MASS_FX_STYLE_DEFAULTS), effects });

const PRESETS: FontMakerPreset[] = [
  { id: "big", slot: "bigFont", size: 128, color: WHITE, lineHeight: 101.6, style: styleOf([outline(5), shadow(40, 8, 5)]) },
  {
    id: "gold",
    slot: "goldFont",
    size: 96,
    color: WHITE,
    lineHeight: 108.3,
    style: styleOf([outline(3), goldGradient(), shadow(29, 5, 3)]),
  },
  { id: "chat", slot: "chatFont", size: 56, color: WHITE, lineHeight: 116.1, style: styleOf([]) },
  { id: "level", slot: "gjFont01", size: 128, color: WHITE, lineHeight: 117.2, style: styleOf([outline(5), shadow(40, 8, 5)]) },
];

const LIMITS = {
  minSize: 8,
  maxSize: 512,
  minLineHeight: 50,
  maxLineHeight: 300,
  maxLetterSpacing: 200,
  maxBaselineShift: 300,
  maxSampleChars: 300,
  maxExtraChars: 2000,
};

const sampleTextOf = (slot: string): string =>
  slot === "bigFont"
    ? "LEVEL COMPLETE\nPractice Mode\n0123456789"
    : slot === "goldFont"
      ? "LEVEL COMPLETE\nNew Best 100%"
      : slot === "chatFont"
        ? "Practice Mode\nThe quick brown fox jumps over the lazy dog"
        : "Nova Circuit 100%\nABCDEFG 0123456789";

const startingFont = (slot: string): FontMakerFontChoice =>
  slot === "chatFont"
    ? { family: "DejaVu Sans", weight: 400, italic: false }
    : { family: "Lilita One", weight: 700, italic: false };

function startingEntry(slot: string): FontMakerEntry {
  const preset = PRESETS.find((known) => known.id === presetIdOf(slot)) ?? PRESETS[0];
  return {
    slot,
    font: startingFont(slot),
    size: preset.size,
    color: preset.color,
    preset: preset.id,
    style: clone(preset.style),
    sampleText: sampleTextOf(slot),
    letterSpacing: 0,
    lineHeight: preset.lineHeight,
    baselineShift: 0,
    extraCharacters: "",
  };
}

let ids = 0;
const newConfig = (slots: readonly string[] = FONT_MAKER_MAIN_SLOTS): FontMakerConfig => ({
  format: "tm2-font-maker",
  schema: 1,
  id: `mock-${(ids += 1).toString().padStart(4, "0")}`,
  fonts: slots.map(startingEntry),
});

// ---- Drawing ----------------------------------------------------------------------------------

const n = (value: number): string => (Math.round(value * 100) / 100).toString();
const rgb = (color: MassFxRgb): string => `rgb(${color[0]},${color[1]},${color[2]})`;
const escapeXml = (text: string): string =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

type Face = { family: MockFamily; weight: number; italic: boolean };

/** The family and the style of it that is nearest to what was asked for, as the engine picks it. */
function faceOf(choice: FontMakerFontChoice): Face {
  const family = findFontMakerFamily(FAMILIES, choice.family) as MockFamily | undefined;
  if (!family) {
    throw new Error(`${NOT_INSTALLED}${choice.family}`);
  }
  const style = nearestFontMakerStyle(family, choice.weight, choice.italic);
  return { family, weight: style.weight, italic: style.italic };
}

const cssFont = (face: Face, size: number): string =>
  `${face.italic ? "italic " : ""}${face.weight} ${n(size)}px '${face.family.name}', ${face.family.generic}`;

// jsdom has no canvas to measure text with; a test gets widths from the count of letters.
const canMeasure = typeof navigator !== "undefined" && !/jsdom/i.test(navigator.userAgent);
let ruler: CanvasRenderingContext2D | null | undefined;

function widthOf(text: string, face: Face, size: number, spacing: number): number {
  const letters = [...text].length;
  if (ruler === undefined) {
    ruler = canMeasure ? document.createElement("canvas").getContext("2d") : null;
  }
  let width = letters * size * (face.family.monospaced ? 0.6 : 0.56);
  if (ruler) {
    ruler.font = cssFont(face, size);
    width = ruler.measureText(text).width;
  }
  return Math.max(0, width + letters * spacing);
}

const fxOfStyle = (style: MassFxStyle): Fx => ({
  blending: style.blending ?? null,
  globalLight: style.globalLight ?? null,
  effects: style.effects.filter((effect) => effect.enabled),
});

type Drawn = { markup: string; width: number; height: number };

/** One line of letters with the font's effects on it. `x` and `top` are where its box starts. */
function lineMarkup(
  text: string,
  entry: FontMakerEntry,
  face: Face,
  quality: FontMakerQuality,
  x: number,
  top: number,
  width: number,
): string {
  if (!text.trim()) {
    return "";
  }
  const k = QUALITY_FACTOR[quality];
  const size = fontMakerSizeAt(entry.size, quality);
  const line = (size * entry.lineHeight) / 100;
  // The letters stand on a line about four fifths down, as in most fonts.
  const base = top + line * 0.5 + size * 0.3 + entry.baselineShift * k;
  const letters =
    `<text xml:space="preserve" x="${n(x)}" y="${n(base)}" font-family="'${face.family.name}', ${face.family.generic}" ` +
    `font-size="${n(size)}" font-weight="${face.weight}"${face.italic ? ' font-style="italic"' : ""}` +
    `${entry.letterSpacing ? ` letter-spacing="${n(entry.letterSpacing * k)}"` : ""} fill="${rgb(entry.color)}">${escapeXml(text)}</text>`;
  return withFx(letters, fxOfStyle(entry.style), quality, [x, top, Math.max(1, width), line]);
}

const svgOf = ({ markup, width, height }: Drawn): string =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${markup}</svg>`;

/** The sample text, each line on its own line of the font. */
function drawSample(entry: FontMakerEntry, face: Face, quality: FontMakerQuality): Drawn {
  const k = QUALITY_FACTOR[quality];
  const size = fontMakerSizeAt(entry.size, quality);
  const line = (size * entry.lineHeight) / 100;
  const reach = fxReach(fxOfStyle(entry.style), quality) + 2;
  const lines = entry.sampleText.split("\n");
  const widths = lines.map((text) => widthOf(text, face, size, entry.letterSpacing * k));
  const width = Math.ceil(Math.max(1, ...widths) + reach * 2);
  const height = Math.ceil(Math.max(1, lines.length) * line + reach * 2);
  const markup = lines
    .map((text, index) => lineMarkup(text, entry, face, quality, reach, reach + index * line, widths[index]))
    .join("");
  return { markup, width, height };
}

const range = (first: number, last: number): number[] =>
  Array.from({ length: last - first + 1 }, (_, index) => first + index);

/**
 * The characters a slot's page has, close to the game's own: the fonts with fewer characters
 * lack the lower-case letters first, and `chatFont` goes on through accented, Greek and Cyrillic
 * letters.
 */
function charactersOf(entry: FontMakerEntry, face: Face): { drawn: string[]; missing: string[] } {
  const count = (SLOTS.find((known) => known.slot === entry.slot)?.characters ?? 96) - advanceOnly(entry.slot);
  const basic = [
    32,
    ...range(65, 90),
    ...range(48, 57),
    ...range(33, 47),
    ...range(58, 64),
    ...range(91, 96),
    ...range(123, 126),
    ...range(97, 122),
    8226,
  ];
  const more = [
    ...range(161, 255),
    ...range(256, 383),
    ...range(913, 929),
    ...range(931, 969),
    ...range(1024, 1279),
    8364,
    8482,
  ];
  const codes = [...basic, ...more].slice(0, count).sort((a, b) => a - b);
  const all = [...new Set([...codes.map((code) => String.fromCodePoint(code)), ...entry.extraCharacters])].filter(
    (letter) => letter !== "\n" && letter !== "\r",
  );
  const has = (letter: string): boolean => !face.family.latinOnly || (letter.codePointAt(0) ?? 0) < 592 || letter === "•";
  return { drawn: all.filter(has), missing: all.filter((letter) => !has(letter)) };
}

type Page = Drawn & { characters: number };

/** Where the ink of a character is around the point it is drawn from. */
type Ink = { left: number; right: number; ascent: number; descent: number };

function inkOf(letter: string, face: Face, size: number): Ink {
  widthOf(letter, face, size, 0);
  if (ruler) {
    const box = ruler.measureText(letter);
    return {
      left: Math.max(0, box.actualBoundingBoxLeft),
      right: Math.max(1, box.actualBoundingBoxRight),
      ascent: Math.max(1, box.actualBoundingBoxAscent),
      descent: Math.max(0, box.actualBoundingBoxDescent),
    };
  }
  return { left: 0, right: size * 0.56, ascent: size * 0.72, descent: size * 0.18 };
}

/** How far the effects show past the ink of a character on each side, in pixels at `quality`. */
type Room = { left: number; right: number; top: number; bottom: number };

/**
 * The room a character needs on the page. The engine cuts each picture to what is not clear, so
 * a shadow that falls to the lower right takes room there and none on the other side.
 */
function roomOf(fx: Fx, quality: FontMakerQuality): Room {
  const k = QUALITY_FACTOR[quality];
  const room: Room = { left: 0, right: 0, top: 0, bottom: 0 };
  const take = (left: number, right: number, top: number, bottom: number): void => {
    room.left = Math.max(room.left, left);
    room.right = Math.max(room.right, right);
    room.top = Math.max(room.top, top);
    room.bottom = Math.max(room.bottom, bottom);
  };
  for (const effect of fx.effects) {
    if (effect.type === "stroke" && effect.position !== "inside") {
      const reach = (effect.position === "center" ? effect.size / 2 : effect.size) * k;
      take(reach, reach, reach, reach);
    } else if (effect.type === "outerGlow") {
      const reach = effect.size * k;
      take(reach, reach, reach, reach);
    } else if (effect.type === "dropShadow") {
      const angle = ((effect.useGlobalLight ? (fx.globalLight?.angle ?? 90) : effect.angle) * Math.PI) / 180;
      const dx = -effect.distance * Math.cos(angle) * k;
      const dy = effect.distance * Math.sin(angle) * k;
      const reach = effect.size * k;
      take(reach - dx, reach + dx, reach - dy, reach + dy);
    }
  }
  return {
    left: Math.ceil(Math.max(0, room.left)),
    right: Math.ceil(Math.max(0, room.right)),
    top: Math.ceil(Math.max(0, room.top)),
    bottom: Math.ceil(Math.max(0, room.bottom)),
  };
}

/**
 * The page with every character of the font on it: each in a box of its own ink with room for
 * the effects, the tallest first, in rows.
 */
function drawPage(entry: FontMakerEntry, face: Face, quality: FontMakerQuality, drawn: string[]): Page {
  const size = fontMakerSizeAt(entry.size, quality);
  const fx = fxOfStyle(entry.style);
  const room = roomOf(fx, quality);
  const gap = 2;
  const cells = drawn
    .filter((letter) => letter.trim())
    .map((letter) => {
      const ink = inkOf(letter, face, size);
      return {
        letter,
        ink,
        width: Math.ceil(ink.left + ink.right) + room.left + room.right + gap,
        height: Math.ceil(ink.ascent + ink.descent) + room.top + room.bottom + gap,
      };
    })
    .sort((a, b) => b.height - a.height);
  type Placed = (typeof cells)[number] & { x: number; y: number };
  const layout = (width: number): { placed: Placed[]; height: number } | null => {
    const placed: Placed[] = [];
    let x = gap;
    let y = gap;
    let row = 0;
    for (const cell of cells) {
      if (cell.width + gap > width) {
        return null;
      }
      if (x + cell.width > width) {
        x = gap;
        y += row;
        row = 0;
      }
      placed.push({ ...cell, x, y });
      x += cell.width;
      row = Math.max(row, cell.height);
    }
    return { placed, height: y + row + gap };
  };
  // The smallest page with sides that are powers of two, as the engine looks for it: a square,
  // then twice as wide, then twice as tall.
  for (let power = 6; 2 ** power <= MAX_PAGE; power += 1) {
    for (const [width, height] of [
      [2 ** power, 2 ** power],
      [2 ** (power + 1), 2 ** power],
      [2 ** power, 2 ** (power + 1)],
    ]) {
      const fit = Math.max(width, height) <= MAX_PAGE ? layout(width) : null;
      if (!fit || fit.height > height) {
        continue;
      }
      const markup = fit.placed
        .map(({ letter, ink, x, y }) => {
          const left = x + room.left;
          const top = y + room.top;
          const letters =
            `<text x="${n(left + ink.left)}" y="${n(top + ink.ascent)}" font-family="'${face.family.name}', ${face.family.generic}" ` +
            `font-size="${n(size)}" font-weight="${face.weight}"${face.italic ? ' font-style="italic"' : ""} ` +
            `fill="${rgb(entry.color)}">${escapeXml(letter)}</text>`;
          return withFx(letters, fx, quality, [left, top, ink.left + ink.right, ink.ascent + ink.descent]);
        })
        .join("");
      return { markup, width, height, characters: drawn.length };
    }
  }
  throw new Error(TOO_LARGE);
}

function preview(request: FontMakerPreviewRequest): FontMakerPreviewReport {
  const { font: entry, quality, view } = request;
  const face = faceOf(entry.font);
  const size = fontMakerSizeAt(entry.size, quality);
  const lineHeight = Math.round((size * entry.lineHeight) / 100);
  const { drawn, missing } = charactersOf(entry, face);
  const page = view === "atlas" ? drawPage(entry, face, quality, drawn) : null;
  const picture = page ?? drawSample(entry, face, quality);
  return {
    slot: entry.slot,
    quality,
    view,
    picture: { dataUrl: svgUrl(svgOf(picture)), width: picture.width, height: picture.height },
    family: face.family.name,
    weight: face.weight,
    italic: face.italic,
    size,
    lineHeight,
    base: Math.round(lineHeight * 0.5 + size * 0.3),
    characters: drawn.length + advanceOnly(entry.slot),
    // The stand-in reads no font file: it says what the engine finds in DejaVu Sans.
    kerningPairs: face.family.monospaced ? 0 : 220,
    missing,
    page: page ? { file: fontMakerFileNames(entry.slot, quality).png, width: page.width, height: page.height } : null,
    leftOut: [],
  };
}

// ---- Configs ----------------------------------------------------------------------------------

const nameOf = (path: string): string => path.slice(path.lastIndexOf("/") + 1);
const folderOf = (path: string): string => path.slice(0, Math.max(0, path.lastIndexOf("/")));

function seededFiles(): Map<string, FontMakerConfig> {
  const aurora = newConfig();
  aurora.fonts[0].font = { family: "Titan One", weight: 400, italic: false };
  aurora.fonts[0].sampleText = "AURORA PACK\nLevel Complete!";
  aurora.fonts[1].font = { family: "Titan One", weight: 400, italic: false };
  const levels = newConfig([...FONT_MAKER_MAIN_SLOTS, "gjFont05", "gjFont12"]);
  levels.fonts[3].font = { family: "Fredoka", weight: 700, italic: false };
  levels.fonts[4].font = { family: "DejaVu Serif", weight: 700, italic: true };
  // From another computer: its title font is not installed here.
  const shared = newConfig();
  shared.fonts[0].font = { family: "Baloo 2", weight: 800, italic: false };
  shared.fonts[0].size = 120;
  shared.fonts[0].preset = null;
  return new Map([
    [`${HOME}/Documents/GD fonts/aurora-pack.${CONFIG_EXTENSION}`, aurora],
    [`${HOME}/Documents/GD fonts/level-fonts.${CONFIG_EXTENSION}`, levels],
    [FONT_MAKER_MOCK_PICKED_CONFIG, shared],
  ]);
}

// ---- The stand-in -----------------------------------------------------------------------------

export function createFontMakerMock(): FontMakerDevMock {
  const files = seededFiles();
  let recent: FontMakerRecentConfig[] = [...files.entries()]
    .filter(([path]) => path !== FONT_MAKER_MOCK_PICKED_CONFIG)
    .map(([path, config], index) => ({
      path,
      name: nameOf(path),
      folder: folderOf(path),
      slots: config.fonts.map((font) => font.slot),
      usedAt: index === 0 ? new Date().toISOString() : "2026-12-28T17:40:00Z",
    }));
  let running = false;
  let cancelled = false;
  let runs = 0;

  const known = (): FontMakerKnownConfigs => ({
    recent: clone(recent),
    folder: recent[0]?.folder ?? CONFIG_FOLDER,
  });
  const remember = (path: string, config: FontMakerConfig): void => {
    recent = [
      {
        path,
        name: nameOf(path),
        folder: folderOf(path),
        slots: config.fonts.map((font) => font.slot),
        usedAt: new Date().toISOString(),
      },
      ...recent.filter((entry) => entry.path !== path),
    ].slice(0, 12);
  };
  const stored = (path: string, config: FontMakerConfig): FontMakerStoredConfig => ({
    path,
    name: nameOf(path),
    config: clone(config),
  });

  const commands: Record<string, (args: Record<string, unknown>) => unknown> = {
    font_maker_info: (): FontMakerInfo => ({
      families: FAMILIES.map(publicFamily),
      slots: clone(SLOTS),
      presets: clone(PRESETS),
      configExtension: CONFIG_EXTENSION,
      limits: { ...LIMITS },
    }),
    font_maker_new_session: () => newConfig(),
    font_maker_slot_entry: ({ slot }) => {
      if (!SLOTS.some((one) => one.slot === slot)) {
        throw new Error("this is not a font of the game");
      }
      return startingEntry(slot as string);
    },
    font_maker_preview: ({ request }) => preview(request as FontMakerPreviewRequest),
    font_maker_recent_configs: () => known(),
    font_maker_forget_recent: ({ path }) => {
      recent = recent.filter((entry) => entry.path !== path);
      return known();
    },
    font_maker_open_config: ({ path }) => {
      const config = files.get(path as string);
      if (!config) {
        throw new Error("this file is not a Font Maker config");
      }
      remember(path as string, config);
      return stored(path as string, config);
    },
    font_maker_save_config: ({ path, config, replace }) => {
      const asked = (path as string).trim();
      const stem = nameOf(asked).replace(new RegExp(`\\.${CONFIG_EXTENSION}$`, "i"), "");
      if (!stem) {
        throw new Error("the config needs a file name");
      }
      const full = asked.toLowerCase().endsWith(`.${CONFIG_EXTENSION}`) ? asked : `${asked}.${CONFIG_EXTENSION}`;
      if (files.has(full) && replace !== true) {
        throw new Error("a file of this name is already in the folder");
      }
      const saved = clone(config as FontMakerConfig);
      files.set(full, saved);
      remember(full, saved);
      return stored(full, saved);
    },
    font_maker_cancel: () => {
      cancelled = true;
      return null;
    },
  };

  const generate = async (
    args: Record<string, unknown>,
    onProgress: (progress: FontMakerGenerateProgress) => void,
  ): Promise<FontMakerGenerateReport> => {
    const request = args.request as FontMakerGenerateRequest;
    if (running) {
      throw new Error("Font Maker is already generating fonts");
    }
    const fonts = request.config.fonts;
    if (fonts.length === 0) {
      throw new Error("the config has no font in it");
    }
    for (const entry of fonts) {
      if (!findFontMakerFamily(FAMILIES, entry.font.family)) {
        throw new Error(`${entry.slot}: ${NOT_INSTALLED}${entry.font.family}`);
      }
    }
    if (request.outputDir === FONT_MAKER_MOCK_FULL_FOLDER) {
      throw new Error("the output folder already has files in it; choose an empty folder or a new one");
    }
    running = true;
    cancelled = false;
    const started = Date.now();
    try {
      const total = fonts.length * FONT_MAKER_QUALITIES.length;
      let done = 0;
      const reports: FontMakerFontReport[] = [];
      for (const entry of fonts) {
        const face = faceOf(entry.font);
        const { drawn, missing } = charactersOf(entry, face);
        const pages = [];
        // The largest first, as the engine draws them.
        for (const quality of [...FONT_MAKER_QUALITIES].reverse()) {
          await wait(110);
          if (cancelled) {
            throw new Error("operation cancelled");
          }
          let page: Page;
          try {
            page = drawPage(entry, face, quality, drawn);
          } catch (err) {
            throw new Error(`${entry.slot}: ${err instanceof Error ? err.message : String(err)}`);
          }
          pages.unshift({
            quality,
            width: page.width,
            height: page.height,
            size: fontMakerSizeAt(entry.size, quality),
            kerningPairs: face.family.monospaced ? 0 : 220,
          });
          done += 1;
          onProgress({ done, total, file: fontMakerFileNames(entry.slot, quality).fnt });
        }
        reports.push({
          slot: entry.slot,
          family: face.family.name,
          weight: face.weight,
          italic: face.italic,
          characters: drawn.length + advanceOnly(entry.slot),
          missing,
          pages,
          leftOut: [],
        });
      }
      runs += 1;
      const word = (request.name ?? "").replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "fonts";
      return {
        outputDir: request.outputDir ?? `${OUTPUT_FOLDER}/${word}-20270101-12${String(runs).padStart(4, "0")}`,
        files: fontMakerPlannedFiles(fonts.map((entry) => entry.slot)).flatMap((file) => [file.fnt, file.png]),
        fonts: reports,
        recordFile: RECORD_FILE,
        elapsedMs: Date.now() - started,
      };
    } finally {
      running = false;
    }
  };

  return {
    commands: Object.keys(commands),
    invoke: async (command, args = {}) => {
      const answer = commands[command];
      if (!answer) {
        throw new Error(`the stand-in engine has no command ${command}`);
      }
      // A moment, as the engine takes one: the screen shows that it is drawing.
      await wait(command === "font_maker_preview" ? 20 : 5);
      return answer(args);
    },
    generate,
    pickConfigFile: () => FONT_MAKER_MOCK_PICKED_CONFIG,
    pickFolder: () => `${HOME}/Packs/My fonts`,
  };
}
