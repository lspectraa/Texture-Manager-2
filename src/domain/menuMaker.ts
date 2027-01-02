/**
 * Menu Maker (tm2-026): the types the engine in `src-tauri/src/core/menu_maker` speaks, and the
 * few helpers a screen needs to read and write them. Desktop only.
 *
 * The engine decides everything: what a button gets from which layer, how it is drawn, what is
 * written. A screen edits a `MenuMakerProject`, asks `resolveMenuMakerButtons` what each button
 * gets and `previewMenuMakerButtons` how it looks, and never works a setting out for itself.
 */
import type {
  MassFxBlendingOptions,
  MassFxEffect,
  MassFxEffectKind,
  MassFxGlobalLight,
  MassFxStyle,
} from "./massFx";
import { maxMassFxInstances } from "./massFx";

// ---- The catalog ---------------------------------------------------------------------------

export type MenuMakerQuality = "sd" | "hd" | "uhd";
export const MENU_MAKER_QUALITIES: readonly MenuMakerQuality[] = ["sd", "hd", "uhd"];

/** What is drawn for a button. */
export type MenuMakerButtonMode = "compose" | "baseOnly" | "symbolOnly" | "keepOriginal" | "customArt";
export type MenuMakerButtonState = "normal" | "on" | "off" | "disabled" | "mod";
export type MenuMakerShape =
  | "circle"
  | "roundedSquare"
  | "card"
  | "cross"
  | "long"
  | "tab"
  | "none"
  | "art";
export type MenuMakerContents = "symbol" | "text" | "symbolText" | "none" | "art";
export type MenuMakerNotInV1Reason = "editorGlyph" | "gameMode";

export interface MenuMakerFamily {
  id: string;
  name: string;
}

/** A box on a template's face, in fractions of the face: its middle and its size. */
export interface MenuMakerSlot {
  cx: number;
  cy: number;
  w: number;
  h: number;
}

export interface MenuMakerShapeSlots {
  name: string;
  symbol: MenuMakerSlot;
  symbolWithLabel: MenuMakerSlot;
  label: MenuMakerSlot;
  labelOnly: MenuMakerSlot;
  symbolBoxFromHeight: boolean;
}

export interface MenuMakerKind {
  id: string;
  family: string;
  name: string;
  shape: MenuMakerShape;
  contents: MenuMakerContents;
  defaultMode: MenuMakerButtonMode;
  /** The mode a kind that is kept by default gets when the user switches it on. */
  optInMode: MenuMakerButtonMode;
  /** False for editor glyphs and game-mode buttons: listed, and not generated in this version. */
  enabledInV1: boolean;
  notInV1Reason?: MenuMakerNotInV1Reason;
}

export interface MenuMakerCatalogSprite {
  /** The frame name, without a quality level. */
  name: string;
  kind: string;
  /** The sheet without a quality level, such as `GJ_GameSheet03`. */
  sheet: string;
  state: MenuMakerButtonState;
  /** The button's size in the game at each quality: `[width, height]`. */
  sizes: Record<MenuMakerQuality, [number, number]>;
  /** A company's logo: kept as it is unless the user replaces it. */
  brand?: boolean;
  /** The words the game's own button says. */
  label?: string;
  noSymbol?: boolean;
}

export interface MenuMakerCatalog {
  schema: number;
  catalogVersion: string;
  gameVersion: string;
  families: MenuMakerFamily[];
  shapes: Partial<Record<MenuMakerShape, MenuMakerShapeSlots>>;
  kinds: MenuMakerKind[];
  sprites: MenuMakerCatalogSprite[];
}

/** A kind of the blank bases Geode ships. */
export interface MenuMakerGeodeKind {
  id: string;
  name: string;
  shape: MenuMakerShape;
  defaultMode: MenuMakerButtonMode;
}

// ---- Bundled symbols and the preset ----------------------------------------------------------

export interface MenuMakerSymbolSet {
  id: string;
  name: string;
  style: string;
  version: string;
  /** SPDX id. */
  license: string;
  licenseFile: string;
  licenseUrl: string | null;
  licenseSha256: string;
  author: string;
  homepage: string;
  repository: string;
  package: string;
  archive: { url: string; sha256: string };
  attributionRequired: boolean;
  background: "none" | "firstPath";
  symbols: number;
}

export interface MenuMakerSymbolRecord {
  /** `set:name`. */
  id: string;
  set: string;
  name: string;
  file: string;
  /** Where the file comes from upstream. */
  source: string;
  license: string;
  author: string;
  authorUrl?: string;
  sha256: string;
  /** The meanings this symbol is the symbol of in its set. */
  meanings: string[];
  /** The buttons whose preset symbol this is in its set. */
  sprites: string[];
}

export interface MenuMakerSymbolManifest {
  schema: number;
  sets: MenuMakerSymbolSet[];
  symbols: MenuMakerSymbolRecord[];
}

export type MenuMakerMatchQuality = "strong" | "fair" | "weak";
export type MenuMakerPresetLevel = "sprite" | "kind" | "family";

/** What a button means ("delete", "settings"), with its symbol in each set. */
export interface MenuMakerMeaning {
  id: string;
  name: string;
  /** The preset symbol, `set:name`. */
  preset: string;
  /** Set id to symbol name, for the sets that have a symbol for this meaning. */
  symbols: Record<string, string>;
  match: MenuMakerMatchQuality;
  trademark?: boolean;
}

export interface MenuMakerPresetData {
  schema: number;
  presetVersion: string;
  catalogVersion: string;
  defaultSet: string;
  meanings: MenuMakerMeaning[];
  sprites: Record<string, string>;
  kinds: Record<string, string>;
  families: Record<string, string>;
}

/** The preset symbol of one button. */
export interface MenuMakerPresetSymbol {
  sprite: string;
  meaning: string;
  meaningName: string;
  /** Whether the meaning is the button's own or falls back to its kind or family. */
  level: MenuMakerPresetLevel;
  /** `set:name`. */
  symbol: string;
  set: string;
  /** The set asked for has no symbol for this meaning; the preset's own set is used. */
  setFallback: boolean;
  match: MenuMakerMatchQuality;
  trademark: boolean;
}

export interface MenuMakerSymbolSvg {
  id: string;
  svg: string;
}

export interface MenuMakerFontFamily {
  name: string;
  styles: { weight: number; italic: boolean }[];
  monospaced: boolean;
}

export interface MenuMakerFonts {
  families: MenuMakerFontFamily[];
  defaultFamily: string | null;
}

// ---- Settings ------------------------------------------------------------------------------

/** "The button has none of this, whatever a weaker layer says." */
export const MENU_MAKER_NONE = { none: true } as const;
export type MenuMakerNone = typeof MENU_MAKER_NONE;

/**
 * One setting in one layer: a value, or none. A setting the layer says nothing about is left
 * out of the object, and a weaker layer decides it.
 */
export type MenuMakerSetting<T> = T | MenuMakerNone;

export function isMenuMakerNone(setting: unknown): setting is MenuMakerNone {
  return (
    typeof setting === "object" &&
    setting !== null &&
    Object.keys(setting).length === 1 &&
    (setting as { none?: unknown }).none === true
  );
}

/** `#RRGGBB`. */
export type MenuMakerColor = string;
/** `"preset"`, a bundled symbol as `set:name`, or a library symbol as `user:<id>`. */
export type MenuMakerSymbolRef = string;
export const MENU_MAKER_PRESET_SYMBOL: MenuMakerSymbolRef = "preset";
export type MenuMakerFlip = "none" | "horizontal" | "vertical" | "both";

export interface MenuMakerTemplateSettings {
  /** One template for every shape. Beats `shapes` in the same layer. */
  id?: MenuMakerSetting<string>;
  shapes?: Partial<Record<MenuMakerShape, MenuMakerSetting<string>>>;
  /** The state whose template art is used, instead of the button's own. */
  variant?: MenuMakerSetting<MenuMakerButtonState>;
  scale?: MenuMakerSetting<number>;
  /** Multiplied into the template's colors, as the game tints a sprite. None: no tint. */
  tint?: MenuMakerSetting<MenuMakerColor>;
  /** Degrees the template's colors are turned around the color wheel, -180 to 180. */
  hue?: MenuMakerSetting<number>;
  /** -1 (gray) to 1. */
  saturation?: MenuMakerSetting<number>;
  /** -1 (black) to 1 (white). */
  brightness?: MenuMakerSetting<number>;
}

export interface MenuMakerSymbolSettings {
  set?: MenuMakerSetting<string>;
  ref?: MenuMakerSetting<MenuMakerSymbolRef>;
  scale?: MenuMakerSetting<number>;
  padding?: MenuMakerSetting<number>;
  /** In fractions of the template's face. */
  offset?: MenuMakerSetting<[number, number]>;
  rotation?: MenuMakerSetting<number>;
  flip?: MenuMakerSetting<MenuMakerFlip>;
}

export interface MenuMakerLabelStroke {
  color: MenuMakerColor;
  /** In fractions of the letter height. */
  width: number;
}

export interface MenuMakerLabelShadow {
  color: MenuMakerColor;
  opacity: number;
  offset: [number, number];
  blur: number;
}

export interface MenuMakerLabelSettings {
  /** Up to 80 characters; `\n` starts a new line, up to 4 lines. */
  text?: MenuMakerSetting<string>;
  /** The family name of a font installed on the computer. */
  font?: MenuMakerSetting<string>;
  weight?: MenuMakerSetting<number>;
  italic?: MenuMakerSetting<boolean>;
  color?: MenuMakerSetting<MenuMakerColor>;
  scale?: MenuMakerSetting<number>;
  stroke?: MenuMakerSetting<MenuMakerLabelStroke>;
  shadow?: MenuMakerSetting<MenuMakerLabelShadow>;
}

// ---- Menu FX -------------------------------------------------------------------------------

/** The part of a button a stack of effects is on. The symbol's stack is on the label too. */
export type MenuFxTarget = "template" | "symbol";
export const MENU_FX_TARGETS: readonly MenuFxTarget[] = ["template", "symbol"];

/**
 * Which effect of a stack: the kind, and a number past the first of a kind. `stroke`,
 * `stroke#2`, `dropShadow`. The first of a kind is drawn on top.
 */
export type MenuFxSlot = string;

const MENU_FX_INSTANCE_MARK = "#";

/** The name of the `instance`th effect of `kind`, counting from 1. */
export function menuFxSlot(kind: MassFxEffectKind, instance = 1): MenuFxSlot {
  return instance <= 1 ? kind : `${kind}${MENU_FX_INSTANCE_MARK}${instance}`;
}

/** The kind and number a slot names, or `null` when it names no effect the app has. */
export function parseMenuFxSlot(
  slot: MenuFxSlot,
  kinds: readonly MassFxEffectKind[],
): { kind: MassFxEffectKind; instance: number } | null {
  const mark = slot.indexOf(MENU_FX_INSTANCE_MARK);
  const name = mark < 0 ? slot : slot.slice(0, mark);
  const kind = kinds.find((known) => known === name);
  if (!kind) {
    return null;
  }
  if (mark < 0) {
    return { kind, instance: 1 };
  }
  const number = slot.slice(mark + 1);
  const instance = /^[0-9]{1,2}$/.test(number) ? Number(number) : 0;
  // `stroke#1` is written `stroke`, so one effect has one name.
  return instance >= 2 && instance <= maxMassFxInstances(kind) ? { kind, instance } : null;
}

/** What one layer says about the effects on one part of a button. Each effect is its own setting. */
export interface MenuFxStack {
  blending?: MenuMakerSetting<MassFxBlendingOptions>;
  globalLight?: MenuMakerSetting<MassFxGlobalLight>;
  effects?: Record<MenuFxSlot, MenuMakerSetting<MassFxEffect>>;
}

export interface MenuFxSettings {
  template?: MenuFxStack;
  symbol?: MenuFxStack;
}

/** How many settings a layer has in a stack: the number beside "Template" or "Symbol". */
export function countMenuFxChanges(stack: MenuFxStack | undefined): number {
  if (!stack) {
    return 0;
  }
  return (
    (stack.blending === undefined ? 0 : 1) +
    (stack.globalLight === undefined ? 0 : 1) +
    Object.keys(stack.effects ?? {}).length
  );
}

/** A saved style: a named set of effects in the app's data, or in a style file. */
export interface MenuFxSavedStyle {
  format: string;
  schema: number;
  id: string;
  name: string;
  style: MassFxStyle;
  createdAt: string;
  updatedAt: string;
}

/** The saved styles called `name`. Capitals and spaces around a name make no other name of it. */
export function savedStylesNamed(
  styles: readonly MenuFxSavedStyle[],
  name: string,
): MenuFxSavedStyle[] {
  const plain = (text: string): string => text.trim().normalize("NFC").toLowerCase();
  return styles.filter((style) => plain(style.name) === plain(name));
}

/** Everything one layer says. Every field is optional: a layer says only what was set in it. */
export interface MenuMakerLayerSettings {
  mode?: MenuMakerSetting<MenuMakerButtonMode>;
  template?: MenuMakerTemplateSettings;
  symbol?: MenuMakerSymbolSettings;
  /** The symbol's color. None: a picture of the user's keeps its own colors. */
  tint?: MenuMakerSetting<MenuMakerColor>;
  label?: MenuMakerLabelSettings;
  menuFx?: MenuFxSettings;
  /** The library id of finished art, for the `customArt` mode. */
  art?: MenuMakerSetting<string>;
  /** Settings for the buttons in one state. In this layer they beat the settings above. */
  states?: Partial<Record<MenuMakerButtonState, MenuMakerLayerSettings>>;
}

// ---- Projects ------------------------------------------------------------------------------

export type MenuMakerSource =
  /** The game's own sheets: from the install the app found, or from `resourcesDir`. */
  | { kind: "gameInstall"; resourcesDir?: string }
  /** A pack folder. */
  | { kind: "folder"; path: string };

export interface MenuMakerUserGroup {
  id: string;
  name: string;
  /** Frame names. A group can hold buttons of any family. */
  members: string[];
  set: MenuMakerLayerSettings;
}

/**
 * A menu. From weakest to strongest: `global`, the catalog's defaults, `families`, `kinds`,
 * `groups` (the one higher in the list wins) and `buttons`.
 */
export interface MenuMakerProject {
  schema: number;
  id: string;
  name: string;
  catalogVersion: string;
  presetVersion: string;
  createdAt: string;
  updatedAt: string;
  source: MenuMakerSource;
  geode: { enabled: boolean; dir?: string };
  global: MenuMakerLayerSettings;
  families: Record<string, MenuMakerLayerSettings>;
  kinds: Record<string, MenuMakerLayerSettings>;
  groups: MenuMakerUserGroup[];
  buttons: Record<string, MenuMakerLayerSettings>;
}

export type MenuMakerStoreKind = "project" | "preset";

export interface MenuMakerProjectSummary {
  id: string;
  name: string;
  updatedAt: string;
  schema: number;
  /** Why the file cannot be opened, when it cannot. */
  problem: string | null;
}

// ---- What a button gets --------------------------------------------------------------------

export interface MenuMakerButtonInfo {
  name: string;
  kind: string;
  family: string;
  shape: MenuMakerShape;
  contents: MenuMakerContents;
  state: MenuMakerButtonState;
  defaultMode: MenuMakerButtonMode;
  enabledInV1: boolean;
  notInV1Reason: MenuMakerNotInV1Reason | null;
  brand: boolean;
  label: string | null;
  noSymbol: boolean;
  /** False for a frame of a Geode mod. */
  cataloged: boolean;
}

/** The layer a setting comes from. */
export type MenuMakerSettingSource =
  | { layer: "button" }
  | { layer: "group"; id: string; name: string }
  | { layer: "kind"; id: string }
  | { layer: "family"; id: string }
  | { layer: "catalog"; level: "sprite" | "kind" }
  | { layer: "global" }
  | { layer: "preset"; level: MenuMakerPresetLevel }
  | { layer: "builtIn" };

export interface MenuMakerResolved<T> {
  /** `null` when the button has none of this. */
  value: T | null;
  source: MenuMakerSettingSource;
  /** Set when the value comes from that layer's settings for the button's state. */
  state: MenuMakerButtonState | null;
  /** True when a layer said "none", as opposed to no layer saying anything. */
  cleared: boolean;
}

export interface MenuFxResolvedEffect extends MenuMakerResolved<MassFxEffect> {
  slot: MenuFxSlot;
}

/** The effects one part of a button gets, each with its own source. */
export interface MenuFxResolved {
  blending: MenuMakerResolved<MassFxBlendingOptions>;
  globalLight: MenuMakerResolved<MassFxGlobalLight>;
  /** In the order of the effects dialog. An effect a layer set to none is listed with no value. */
  effects: MenuFxResolvedEffect[];
}

export type MenuMakerSymbolPick =
  | { kind: "none" }
  | { kind: "bundled"; id: string; set: string; fromPreset: boolean; setFallback: boolean; trademark: boolean }
  | { kind: "user"; asset: string }
  | { kind: "missing"; id: string };

export type MenuMakerKeepReason = "notInV1" | "keepOriginal" | "noTemplate" | "noArt" | "nothingToDraw";
export type MenuMakerOutcome = { kind: "generate" } | { kind: "keep"; reason: MenuMakerKeepReason };

export interface MenuMakerResolvedButton {
  button: MenuMakerButtonInfo;
  /** The ids of the user's groups the button is in, strongest first. */
  groups: string[];
  mode: MenuMakerResolved<MenuMakerButtonMode>;
  template: MenuMakerResolved<string>;
  templateVariant: MenuMakerResolved<MenuMakerButtonState>;
  templateScale: MenuMakerResolved<number>;
  /** No value: the template is not tinted. */
  templateTint: MenuMakerResolved<MenuMakerColor>;
  /** No value for these three: the template's colors are not changed. */
  templateHue: MenuMakerResolved<number>;
  templateSaturation: MenuMakerResolved<number>;
  templateBrightness: MenuMakerResolved<number>;
  symbolSet: MenuMakerResolved<string>;
  symbol: MenuMakerResolved<MenuMakerSymbolRef>;
  symbolScale: MenuMakerResolved<number>;
  symbolPadding: MenuMakerResolved<number>;
  symbolOffset: MenuMakerResolved<[number, number]>;
  symbolRotation: MenuMakerResolved<number>;
  symbolFlip: MenuMakerResolved<MenuMakerFlip>;
  tint: MenuMakerResolved<MenuMakerColor>;
  labelText: MenuMakerResolved<string>;
  labelFont: MenuMakerResolved<string>;
  labelWeight: MenuMakerResolved<number>;
  labelItalic: MenuMakerResolved<boolean>;
  labelColor: MenuMakerResolved<MenuMakerColor>;
  labelScale: MenuMakerResolved<number>;
  labelStroke: MenuMakerResolved<MenuMakerLabelStroke>;
  labelShadow: MenuMakerResolved<MenuMakerLabelShadow>;
  menuFxTemplate: MenuFxResolved;
  menuFxSymbol: MenuFxResolved;
  art: MenuMakerResolved<string>;
  /** The button's preset symbol in the resolved set, whatever symbol it has now. */
  preset: MenuMakerPresetSymbol | null;
  /** The symbol that is drawn. */
  symbolPick: MenuMakerSymbolPick;
  outcome: MenuMakerOutcome;
}

// ---- The user's library --------------------------------------------------------------------

export type MenuMakerAssetKind = "template" | "symbol" | "art";
/** Where a picture comes from. `unknown` is used and reported, never refused. */
export type MenuMakerAssetOrigin = "ownWork" | "freeLicense" | "permission" | "unknown";

export interface MenuMakerAssetCredit {
  origin: MenuMakerAssetOrigin;
  author: string;
  license: string;
  source: string;
  note: string;
}

export interface MenuMakerRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface MenuMakerTemplateSlot extends MenuMakerSlot {
  padding?: number;
  alignX?: "left" | "center" | "right";
  alignY?: "top" | "middle" | "bottom";
  squareFromHeight?: boolean;
}

/** How a template's picture goes on a button. */
export interface MenuMakerTemplateManifest {
  shape: MenuMakerShape;
  fit?: "contain" | "stretch" | "nineSlice";
  /** The part of the picture that is the button, in fractions of the picture. */
  face: MenuMakerRect;
  nineSlice?: { left: number; top: number; right: number; bottom: number };
  slots?: {
    symbol?: MenuMakerTemplateSlot;
    symbolWithLabel?: MenuMakerTemplateSlot;
    label?: MenuMakerTemplateSlot;
    labelOnly?: MenuMakerTemplateSlot;
  };
  /** Library ids of the art for other states. */
  variants?: Partial<Record<MenuMakerButtonState, string>>;
  /** Library ids of pictures made for one quality. */
  qualities?: Partial<Record<MenuMakerQuality, string>>;
}

export interface MenuMakerAssetRecord {
  schema: number;
  id: string;
  kind: MenuMakerAssetKind;
  format: "png" | "svg";
  name: string;
  width: number;
  height: number;
  sha256: string;
  credit: MenuMakerAssetCredit;
  addedAt: string;
  template?: MenuMakerTemplateManifest;
}

export interface MenuMakerImportRequest {
  kind: MenuMakerAssetKind;
  name?: string;
  credit?: Partial<MenuMakerAssetCredit>;
  /** For a template. Left out: suggested from the picture. */
  template?: MenuMakerTemplateManifest;
}

export interface MenuMakerAssetUpdate {
  name?: string;
  credit?: MenuMakerAssetCredit;
  template?: MenuMakerTemplateManifest;
}

// ---- Previews, sources and runs ------------------------------------------------------------

export type MenuMakerNoteCode =
  | "unknownSource"
  | "trademark"
  | "missingAsset"
  | "missingSymbol"
  | "fontNotInstalled"
  | "noFonts"
  | "templateUpscaled"
  | "templateTooLarge"
  | "templatePictureMissing"
  | "symbolSetFallback"
  | "styleTooLarge"
  | "patternMissing"
  | "shapeMismatch"
  | "notDrawn";

/** Something the user should know about one button. A warning never stops a run. */
export interface MenuMakerNote {
  code: MenuMakerNoteCode;
  level: "info" | "warning";
  sprite: string;
  message: string;
  /** The library id or symbol id the note is about. */
  subject: string | null;
}

export type MenuMakerUsedSymbol =
  | { kind: "bundled"; id: string; fromPreset: boolean }
  | { kind: "user"; asset: string };

export interface MenuMakerUsed {
  template: string | null;
  /** Pictures the template has for a state or a quality that were drawn in place of its own. */
  templatePictures: string[];
  symbol: MenuMakerUsedSymbol | null;
  art: string | null;
  font: string | null;
  label: string | null;
  /** The colors of the template, or of the custom art, were changed. */
  templateRecolored: boolean;
  menuFxTemplate: boolean;
  menuFxSymbol: boolean;
}

export interface MenuMakerPreviewRequest {
  sprites: string[];
  quality: MenuMakerQuality;
  /** The canvas of each Geode frame at this quality, from its sheet. */
  canvases?: Record<string, [number, number]>;
}

export interface MenuMakerButtonPreview {
  sprite: string;
  outcome: MenuMakerOutcome;
  /** A PNG data URL. `null` for a button that is kept or could not be drawn. */
  png: string | null;
  width: number;
  height: number;
  canvas: [number, number] | null;
  /** How far the picture reaches past the canvas: left, top, right, bottom. */
  padding: [number, number, number, number];
  used: MenuMakerUsed | null;
  notes: MenuMakerNote[];
}

export interface MenuMakerOriginalsRequest {
  /** Frame names: sprites of the catalog, or frames of a Geode mod. Up to 96 at once. */
  sprites: string[];
  quality: MenuMakerQuality;
  /** The longer side of each picture at most, in pixels. Left out: the sprite's own size. */
  maxSide?: number;
}

/** A button as the source has it, before Menu Maker changes anything. */
export interface MenuMakerOriginalSprite {
  sprite: string;
  /** A PNG data URL. `null` when the source has no such sprite at this quality. */
  png: string | null;
  /** The size of the sprite in its sheet, whatever size the picture has. */
  width: number;
  height: number;
}

/** Buttons one call gives the original art of at most. */
export const MENU_MAKER_MAX_ORIGINALS = 96;

/** What a run would say, worked out without writing anything. */
export interface MenuMakerCreditsPreview {
  /** The text `CREDITS.txt` would have if the pack were generated now. */
  text: string;
  generated: number;
  kept: number;
  notes: MenuMakerNote[];
}

export interface MenuMakerSourceInfo {
  dir: string;
  sheets: { base: string; quality: MenuMakerQuality; stem: string; catalogSprites: number }[];
  qualities: MenuMakerQuality[];
}

export interface MenuMakerGeodeFrame {
  button: MenuMakerButtonInfo;
  /** The canvas in this sheet, in pixels. */
  size: [number, number];
}

export interface MenuMakerGeodeSheet {
  modId: string;
  stem: string;
  base: string;
  quality: MenuMakerQuality;
  frames: MenuMakerGeodeFrame[];
}

export interface MenuMakerGenerateRequest {
  project: MenuMakerProject;
  /** Empty or left out: every quality the source has. */
  qualities?: MenuMakerQuality[];
  /**
   * Left out: a new folder in the app's data. An earlier pack of the same project in the folder
   * is replaced. Files the app did not write stay, and stop the run when they are in its way.
   */
  outputDir?: string;
}

export interface MenuMakerGenerateProgress {
  sheetsDone: number;
  sheetsTotal: number;
  sheet: string;
}

export interface MenuMakerGenerateReport {
  outputDir: string;
  sheets: { sheet: string; quality: MenuMakerQuality; generated: number; kept: number }[];
  generated: number;
  kept: number;
  notes: MenuMakerNote[];
  creditsFile: string;
  provenanceFile: string;
  elapsedMs: number;
}
