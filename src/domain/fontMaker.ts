/**
 * Font Maker (tm2-028): the session of game fonts the user edits, as the engine reads and writes
 * it (`src-tauri/src/core/font_maker`), and what the screen works out from it without asking.
 *
 * ADR-003: Font Maker is an interactive tool with dedicated invokes, not a batch operation.
 * See docs/adrs/003-batch-vs-dedicated-invokes.md
 */
import type { MassFxEffectKind, MassFxRgb, MassFxStyle } from "./massFx";

// ---- What the engine answers ------------------------------------------------------------------

export type FontMakerQuality = "sd" | "hd" | "uhd";
/** The qualities a font is written at, lowest first: the order of the files of a font. */
export const FONT_MAKER_QUALITIES: readonly FontMakerQuality[] = ["sd", "hd", "uhd"];

/** What the stage shows of a font: its sample text, or the page of its letters. */
export type FontMakerView = "sample" | "atlas";
export const FONT_MAKER_VIEWS: readonly FontMakerView[] = ["sample", "atlas"];

/** The font of the computer a slot is drawn with. */
export type FontMakerFontChoice = {
  family: string;
  /** 100 to 900. */
  weight: number;
  italic: boolean;
};

/** One game font of a session. Sizes and effects are in UHD pixels. */
export type FontMakerEntry = {
  /** `bigFont`, `goldFont`, `chatFont`, `gjFont01` to `gjFont59`. */
  slot: string;
  font: FontMakerFontChoice;
  /** The font size at UHD. HD is half of it and SD a quarter. */
  size: number;
  /** The color of the letters before any effect. */
  color: MassFxRgb;
  /** The starter preset the font was last set to. */
  preset: string | null;
  style: MassFxStyle;
  sampleText: string;
  letterSpacing: number;
  /** The height of a line as a percentage of the size, to a tenth. */
  lineHeight: number;
  baselineShift: number;
  /** Characters the font gets besides those the game's own file of the slot has. */
  extraCharacters: string;
};

/** A session: what a config file holds. */
export type FontMakerConfig = {
  format: string;
  schema: number;
  id: string;
  fonts: FontMakerEntry[];
};

export type FontMakerInstalledStyle = { weight: number; italic: boolean };

export type FontMakerInstalledFamily = {
  name: string;
  styles: FontMakerInstalledStyle[];
  monospaced: boolean;
  file: string;
};

export type FontMakerSlotInfo = {
  slot: string;
  /** Whether a new session has it. The level fonts are only ever added by the user. */
  inNewSession: boolean;
  characters: number;
  preset: string;
};

export type FontMakerPreset = {
  id: string;
  /** The slot whose look it comes close to. */
  slot: string;
  size: number;
  color: MassFxRgb;
  lineHeight: number;
  style: MassFxStyle;
};

export type FontMakerLimits = {
  minSize: number;
  maxSize: number;
  minLineHeight: number;
  maxLineHeight: number;
  maxLetterSpacing: number;
  maxBaselineShift: number;
  maxSampleChars: number;
  maxExtraChars: number;
};

/** What the tool needs once, when it opens. */
export type FontMakerInfo = {
  families: FontMakerInstalledFamily[];
  slots: FontMakerSlotInfo[];
  presets: FontMakerPreset[];
  /** What a config file's name ends with, without the dot. */
  configExtension: string;
  limits: FontMakerLimits;
};

export type FontMakerPreviewRequest = {
  font: FontMakerEntry;
  quality: FontMakerQuality;
  view: FontMakerView;
};

export type FontMakerPicture = { dataUrl: string; width: number; height: number };

export type FontMakerPreviewReport = {
  slot: string;
  quality: FontMakerQuality;
  view: FontMakerView;
  picture: FontMakerPicture;
  /** The font that is drawn: the nearest the family has to what was asked for. */
  family: string;
  weight: number;
  italic: boolean;
  /** The numbers of the font file at this quality. */
  size: number;
  lineHeight: number;
  base: number;
  characters: number;
  kerningPairs: number;
  /** The characters the font does not have. */
  missing: string[];
  /** For the page: its file and its real size. */
  page: { file: string; width: number; height: number } | null;
  /** Effects that are not drawn because their custom pattern was removed. */
  leftOut: MassFxEffectKind[];
};

export type FontMakerRecentConfig = {
  path: string;
  name: string;
  folder: string;
  slots: string[];
  /** `2026-12-31T19:04:00Z`. */
  usedAt: string;
};

export type FontMakerKnownConfigs = {
  recent: FontMakerRecentConfig[];
  /** The folder a new config is offered to be saved in. */
  folder: string;
};

export type FontMakerStoredConfig = { path: string; name: string; config: FontMakerConfig };

export type FontMakerGenerateRequest = {
  config: FontMakerConfig;
  /** Left out: a new folder of Font Maker's own. */
  outputDir?: string;
  /** What the session is called, for the name of a new folder. */
  name?: string;
};

export type FontMakerPageReport = {
  quality: FontMakerQuality;
  width: number;
  height: number;
  size: number;
  kerningPairs: number;
};

export type FontMakerFontReport = {
  slot: string;
  family: string;
  weight: number;
  italic: boolean;
  characters: number;
  missing: string[];
  pages: FontMakerPageReport[];
  leftOut: MassFxEffectKind[];
};

export type FontMakerGenerateReport = {
  outputDir: string;
  files: string[];
  fonts: FontMakerFontReport[];
  recordFile: string;
  elapsedMs: number;
};

export type FontMakerGenerateProgress = { done: number; total: number; file: string };

// ---- Slots and files --------------------------------------------------------------------------

/** The fonts every session has. The level fonts are added one by one, by the user. */
export const FONT_MAKER_MAIN_SLOTS: readonly string[] = ["bigFont", "goldFont", "chatFont"];

const LEVEL_FONT = /^gjFont(\d{2})$/;

/** Where a slot stands among the game's fonts: the three main fonts, then the level fonts. */
export function fontMakerSlotOrder(slot: string): number {
  const main = FONT_MAKER_MAIN_SLOTS.indexOf(slot);
  if (main >= 0) {
    return main;
  }
  const level = LEVEL_FONT.exec(slot);
  return level ? FONT_MAKER_MAIN_SLOTS.length + Number(level[1]) : Number.MAX_SAFE_INTEGER;
}

export function isFontMakerLevelSlot(slot: string): boolean {
  return LEVEL_FONT.test(slot);
}

const QUALITY_SUFFIX: Readonly<Record<FontMakerQuality, string>> = { sd: "", hd: "-hd", uhd: "-uhd" };
const QUALITY_SCALE: Readonly<Record<FontMakerQuality, number>> = { sd: 0.25, hd: 0.5, uhd: 1 };

/** The font file and the page of a slot at a quality, as the game looks for them. */
export function fontMakerFileNames(slot: string, quality: FontMakerQuality): { fnt: string; png: string } {
  const stem = `${slot}${QUALITY_SUFFIX[quality]}`;
  return { fnt: `${stem}.fnt`, png: `${stem}.png` };
}

export type FontMakerPlannedFile = { slot: string; quality: FontMakerQuality; fnt: string; png: string };

/** Every file a run writes for these slots: for each font SD, HD and UHD. */
export function fontMakerPlannedFiles(slots: readonly string[]): FontMakerPlannedFile[] {
  return slots.flatMap((slot) =>
    FONT_MAKER_QUALITIES.map((quality) => ({ slot, quality, ...fontMakerFileNames(slot, quality) })),
  );
}

/** The font size in the file of a quality, for a size given at UHD. */
export function fontMakerSizeAt(size: number, quality: FontMakerQuality): number {
  return Math.max(1, Math.round(size * QUALITY_SCALE[quality]));
}

/**
 * How large a picture of a quality is shown for the three to take the same room, as they do in
 * the game: the SD picture is drawn four times as large as its pixels, the HD one twice.
 */
export function fontMakerShownScale(quality: FontMakerQuality): number {
  return 1 / QUALITY_SCALE[quality];
}

// ---- The fonts of the computer ----------------------------------------------------------------

const nameKey = (name: string): string => name.trim().toLowerCase();

export function findFontMakerFamily(
  families: readonly FontMakerInstalledFamily[],
  family: string,
): FontMakerInstalledFamily | undefined {
  const key = nameKey(family);
  return families.find((entry) => nameKey(entry.name) === key);
}

/** The fonts of a session that this computer does not have, by slot. */
export function fontMakerMissingSlots(
  config: FontMakerConfig,
  families: readonly FontMakerInstalledFamily[],
): string[] {
  return config.fonts
    .filter((font) => findFontMakerFamily(families, font.font.family) === undefined)
    .map((font) => font.slot);
}

/** The styles of a family, lightest first and upright before italic, each once. */
export function fontMakerStyles(family: FontMakerInstalledFamily | undefined): FontMakerInstalledStyle[] {
  const seen = new Set<string>();
  return [...(family?.styles ?? [])]
    .filter((style) => {
      const key = `${style.weight}:${style.italic}`;
      return seen.has(key) ? false : (seen.add(key), true);
    })
    .sort((a, b) => a.weight - b.weight || Number(a.italic) - Number(b.italic));
}

/** The style of a family that is nearest to a weight and a slant: what the engine draws. */
export function nearestFontMakerStyle(
  family: FontMakerInstalledFamily | undefined,
  weight: number,
  italic: boolean,
): FontMakerInstalledStyle {
  const styles = fontMakerStyles(family);
  if (styles.length === 0) {
    return { weight, italic };
  }
  const score = (style: FontMakerInstalledStyle): number =>
    (style.italic === italic ? 0 : 1000) + Math.abs(style.weight - weight);
  return styles.reduce((best, style) => (score(style) < score(best) ? style : best));
}

// ---- Editing a session ------------------------------------------------------------------------

export function fontMakerEntry(config: FontMakerConfig | null, slot: string): FontMakerEntry | undefined {
  return config?.fonts.find((font) => font.slot === slot);
}

/** The session with one of its fonts changed. */
export function updateFontMakerEntry(
  config: FontMakerConfig,
  slot: string,
  patch: Partial<Omit<FontMakerEntry, "slot">>,
): FontMakerConfig {
  return { ...config, fonts: config.fonts.map((font) => (font.slot === slot ? { ...font, ...patch } : font)) };
}

/** The session with a font more, in the game's order. A slot it already has stays as it is. */
export function addFontMakerEntry(config: FontMakerConfig, entry: FontMakerEntry): FontMakerConfig {
  if (config.fonts.some((font) => font.slot === entry.slot)) {
    return config;
  }
  const fonts = [...config.fonts, entry].sort(
    (a, b) => fontMakerSlotOrder(a.slot) - fontMakerSlotOrder(b.slot),
  );
  return { ...config, fonts };
}

/** The session without a level font. The three main fonts are always part of it. */
export function removeFontMakerEntry(config: FontMakerConfig, slot: string): FontMakerConfig {
  if (!isFontMakerLevelSlot(slot)) {
    return config;
  }
  return { ...config, fonts: config.fonts.filter((font) => font.slot !== slot) };
}

/**
 * A font with the look of a starter preset: its size, color, line height and effects. The font
 * of the computer, the sample text and the extra characters are the user's and stay.
 */
export function applyFontMakerPreset(entry: FontMakerEntry, preset: FontMakerPreset): FontMakerEntry {
  return {
    ...entry,
    preset: preset.id,
    size: preset.size,
    color: [...preset.color],
    lineHeight: preset.lineHeight,
    letterSpacing: 0,
    baselineShift: 0,
    style: structuredClone(preset.style),
  };
}

/** How many effects of a font are switched on. */
export function countFontMakerEffects(style: MassFxStyle): number {
  return style.effects.filter((effect) => effect.enabled).length;
}

// ---- Config files -----------------------------------------------------------------------------

/** A config file's name without its ending: `neon-harbor.tm2font` is `neon-harbor`. */
export function fontMakerConfigStem(name: string, extension: string): string {
  const ending = `.${extension}`.toLowerCase();
  return name.toLowerCase().endsWith(ending) ? name.slice(0, -ending.length) : name;
}

/** What a file name cannot have on one system or another. */
const BAD_NAME_CHARACTERS = /[<>:"/\\|?*\u0000-\u001f]/;
/** Names Windows keeps for itself, whatever their ending. */
const RESERVED_NAMES = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;
export const FONT_MAKER_MAX_FILE_NAME = 80;

/** Why a config cannot be saved under `name` (without its ending). `null`: it can. */
export function fontMakerFileNameProblem(name: string): "empty" | "characters" | "reserved" | "long" | null {
  const trimmed = name.trim();
  if (!trimmed) {
    return "empty";
  }
  if (BAD_NAME_CHARACTERS.test(trimmed) || trimmed.startsWith(".") || trimmed.endsWith(".")) {
    return "characters";
  }
  if (RESERVED_NAMES.test(trimmed.split(".")[0] ?? "")) {
    return "reserved";
  }
  return trimmed.length > FONT_MAKER_MAX_FILE_NAME ? "long" : null;
}

/** A folder and a file name as one path, with the separator the folder is written with. */
export function joinFontMakerPath(folder: string, name: string): string {
  const separator = folder.includes("\\") && !folder.includes("/") ? "\\" : "/";
  return `${folder.replace(/[\\/]+$/, "")}${separator}${name}`;
}

/** The last two folders of a path, for a list that has no room for all of it. */
export function shortFontMakerFolder(folder: string): string {
  const parts = folder.split(/[\\/]+/).filter(Boolean);
  return parts.length <= 2 ? folder : `… / ${parts.slice(-2).join(" / ")}`;
}

// ---- Undo, redo, and what is not saved ----------------------------------------------------------

export const FONT_MAKER_HISTORY_LIMIT = 100;

export type FontMakerFile = { path: string; name: string };

export type FontMakerHistory = {
  past: FontMakerConfig[];
  /** The session on screen. `null` until the first one is there. */
  present: FontMakerConfig | null;
  future: FontMakerConfig[];
  /** What the last change was to, so that dragging one slider is one step. */
  lastKey: string | null;
  /** The session as its file has it, or as it was when it was new. */
  saved: FontMakerConfig | null;
  /** The config file of the session. `null`: it was never saved. */
  file: FontMakerFile | null;
};

export const EMPTY_FONT_MAKER_HISTORY: FontMakerHistory = {
  past: [],
  present: null,
  future: [],
  lastKey: null,
  saved: null,
  file: null,
};

export type FontMakerHistoryAction =
  /** Another session takes the screen: a new one (`file: null`) or an opened config. */
  | { type: "open"; config: FontMakerConfig; file: FontMakerFile | null }
  | { type: "set"; config: FontMakerConfig; key?: string }
  | { type: "undo" }
  | { type: "redo" }
  | { type: "settle" }
  /** `config`, the session as it was when the save was asked for, is now in `file`. */
  | { type: "saved"; config: FontMakerConfig; file: FontMakerFile };

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

export function fontMakerHistoryReducer(
  state: FontMakerHistory,
  action: FontMakerHistoryAction,
): FontMakerHistory {
  switch (action.type) {
    case "open":
      return {
        past: [],
        present: action.config,
        future: [],
        lastKey: null,
        saved: action.config,
        file: action.file,
      };
    case "set": {
      if (state.present === null || same(action.config, state.present)) {
        return state;
      }
      const key = action.key ?? null;
      // More of the change that was just made: the step it started stays the one to undo.
      if (key !== null && key === state.lastKey && state.past.length > 0) {
        return { ...state, present: action.config, future: [] };
      }
      return {
        ...state,
        past: [...state.past, state.present].slice(-FONT_MAKER_HISTORY_LIMIT),
        present: action.config,
        future: [],
        lastKey: key,
      };
    }
    case "undo": {
      const previous = state.past[state.past.length - 1];
      if (!previous || state.present === null) {
        return state;
      }
      return {
        ...state,
        past: state.past.slice(0, -1),
        present: previous,
        future: [state.present, ...state.future],
        lastKey: null,
      };
    }
    case "redo": {
      const next = state.future[0];
      if (!next || state.present === null) {
        return state;
      }
      return {
        ...state,
        past: [...state.past, state.present].slice(-FONT_MAKER_HISTORY_LIMIT),
        present: next,
        future: state.future.slice(1),
        lastKey: null,
      };
    }
    case "settle":
      return state.lastKey === null ? state : { ...state, lastKey: null };
    case "saved":
      // What is on screen stays as it is, with a change made while the file was being written:
      // only what counts as saved moves.
      return { ...state, saved: action.config, file: action.file, lastKey: null };
    default: {
      const _exhaustive: never = action;
      void _exhaustive;
      return state;
    }
  }
}

/** Whether the session has changes its file does not have. */
export function fontMakerHasUnsavedChanges(history: FontMakerHistory): boolean {
  return history.present !== null && !same(history.present, history.saved);
}

/** The fonts that differ from the saved session, and those it does not have yet. */
export function fontMakerUnsavedSlots(history: FontMakerHistory): string[] {
  const { present, saved } = history;
  if (!present) {
    return [];
  }
  return present.fonts
    .filter((font) => !same(font, fontMakerEntry(saved, font.slot)))
    .map((font) => font.slot);
}

/** Where a session stands with its file. */
export type FontMakerSaveState = "saved" | "unsaved" | "new";

export function fontMakerSaveState(history: FontMakerHistory): FontMakerSaveState {
  if (fontMakerHasUnsavedChanges(history)) {
    return "unsaved";
  }
  return history.file ? "saved" : "new";
}
