/** Showcase (tm2-036): the options of a picture, and what the engine answers about a pack. */

export const SHOWCASE_PRESETS = ["fullSheet", "thumbnail", "square", "tall"] as const;
export type ShowcasePreset = (typeof SHOWCASE_PRESETS)[number];

/** In the order they have on a picture. */
export const SHOWCASE_SECTIONS = ["icons", "buttons", "sprites", "fonts", "backgrounds", "grounds"] as const;
export type ShowcaseSection = (typeof SHOWCASE_SECTIONS)[number];

export const SHOWCASE_BACKGROUNDS = ["gradient", "solid", "pack"] as const;
export type ShowcaseBackground = (typeof SHOWCASE_BACKGROUNDS)[number];

/** In the order of the game's icon kit, and of the labels the engine gets. */
export const SHOWCASE_ICON_TYPES = [
  "cube",
  "ship",
  "ball",
  "ufo",
  "wave",
  "robot",
  "spider",
  "swing",
  "jetpack",
] as const;
export type ShowcaseIconType = (typeof SHOWCASE_ICON_TYPES)[number];

export const SHOWCASE_FORMATS = ["png", "jpg"] as const;
export type ShowcaseFormat = (typeof SHOWCASE_FORMATS)[number];

/** What the user chooses. Colors are `#RRGGBB`. The engine reads every one of these. */
export type ShowcaseOptions = {
  preset: ShowcasePreset;
  sections: ShowcaseSection[];
  background: {
    kind: ShowcaseBackground;
    /** The solid color, and the top of the gradient. */
    color: string;
    /** The bottom of the gradient. */
    colorTo: string;
  };
  iconColors: { primary: string; secondary: string; glow: boolean };
  title: string;
  byline: string;
  packImage: boolean;
  watermark: boolean;
};

/** The words on the picture that the user does not type, in the language of the app. */
export type ShowcaseLabels = Record<ShowcaseSection, string> & {
  /** One for each of `SHOWCASE_ICON_TYPES`. */
  iconTypes: string[];
  watermark: string;
};

export type ShowcaseRequestOptions = ShowcaseOptions & { labels: ShowcaseLabels };

export type ShowcaseSummary = {
  packDir: string;
  /** From `pack.json`, else the folder's name. */
  name: string;
  /** From `pack.json`, else empty. */
  author: string;
  hasPackImage: boolean;
  /** False: no install of the game was found, so what the pack left unchanged is shown too. */
  compared: boolean;
  icons: { kind: ShowcaseIconType; count: number }[];
  buttons: number;
  sprites: number;
  fonts: string[];
  backgrounds: number;
  grounds: number;
  /** Pieces left out because they look like the game's. */
  unchanged: number;
  /** Files of the pack that could not be read. */
  unreadable: string[];
};

/**
 * How far a scan is. It looks through the names in the sheets first and then reads the pictures it
 * chose. Each stage counts from 0 to a total of its own.
 */
export type ShowcaseProgress = { stage: "planning" | "reading"; done: number; total: number };

/** A size a picture can be exported in. `scale` is in percent of the plain one. */
export type ShowcaseSize = { scale: number; width: number; height: number };

export type ShowcasePreview = {
  dataUrl: string;
  /** The plain size first. There is always one. */
  sizes: ShowcaseSize[];
  /** The blurred background was asked for, and the pack has none. */
  lacksPackBackground: boolean;
};

export type ShowcaseExportRequest = {
  dest: string;
  format: ShowcaseFormat;
  scale: number;
  options: ShowcaseRequestOptions;
};

export type ShowcaseExported = { path: string; width: number; height: number; bytes: number };

/** What the app keeps of the page while another tool is open. */
export type ShowcaseState = {
  packDir: string;
  options: ShowcaseOptions;
  /** The pack that the title and the author line were filled in for. */
  filledFor: string;
};

/** Longest title and author line the engine takes. */
export const SHOWCASE_TEXT_MAX = 120;

export function defaultShowcaseState(): ShowcaseState {
  return {
    packDir: "",
    filledFor: "",
    options: {
      preset: "fullSheet",
      sections: [...SHOWCASE_SECTIONS],
      background: { kind: "gradient", color: "#1B1F33", colorTo: "#0C0E16" },
      // The colors the game gives a new player.
      iconColors: { primary: "#7DFF00", secondary: "#00FFFF", glow: true },
      title: "",
      byline: "",
      packImage: true,
      watermark: true,
    },
  };
}

/** How many pieces a pack has for each section. */
export function showcaseCounts(summary: ShowcaseSummary): Record<ShowcaseSection, number> {
  return {
    icons: summary.icons.reduce((sum, { count }) => sum + count, 0),
    buttons: summary.buttons,
    sprites: summary.sprites,
    fonts: summary.fonts.length,
    backgrounds: summary.backgrounds,
    grounds: summary.grounds,
  };
}

/** The sections with one switched on or off, always in their own order. */
export function withShowcaseSection(
  sections: readonly ShowcaseSection[],
  section: ShowcaseSection,
  on: boolean,
): ShowcaseSection[] {
  return SHOWCASE_SECTIONS.filter((entry) => (entry === section ? on : sections.includes(entry)));
}

/** The chosen size, or the plain one for a picture that cannot be had in it. */
export function showcaseSizeFor(
  sizes: readonly ShowcaseSize[],
  scale: number,
): ShowcaseSize | undefined {
  return sizes.find((size) => size.scale === scale) ?? sizes[0];
}

/** What no file system of a computer takes in a name. */
// eslint-disable-next-line no-control-regex
const NOT_IN_FILE_NAMES = /[<>:"/\\|?*\u0000-\u001F]+/g;
const FILE_NAME_MAX = 80;

/** The name the save dialog offers, such as `Nebula showcase 1280x720.png`. */
export function showcaseFileName(title: string, size: ShowcaseSize, format: ShowcaseFormat): string {
  const name = Array.from(title.replace(NOT_IN_FILE_NAMES, " ").replace(/\s+/g, " ").trim())
    .slice(0, FILE_NAME_MAX)
    .join("")
    // Windows drops dots at the end, and a leading one hides the file elsewhere.
    .replace(/^[.\s]+|[.\s]+$/g, "");
  return `${name ? `${name} ` : ""}showcase ${size.width}x${size.height}.${format}`;
}
