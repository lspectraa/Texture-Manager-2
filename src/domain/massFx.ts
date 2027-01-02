import defaultsJson from "./massFxDefaults.json";

/**
 * Mass FX: the layer style a run applies to every icon of a pack.
 *
 * The shapes mirror `src-tauri/src/core/mass_fx/style.rs`. The defaults come from
 * `massFxDefaults.json`, which a Rust test writes from the engine's own defaults.
 */

export type MassFxBlendMode =
  | "normal"
  | "dissolve"
  | "darken"
  | "multiply"
  | "colorBurn"
  | "linearBurn"
  | "darkerColor"
  | "lighten"
  | "screen"
  | "colorDodge"
  | "linearDodge"
  | "lighterColor"
  | "overlay"
  | "softLight"
  | "hardLight"
  | "vividLight"
  | "linearLight"
  | "pinLight"
  | "hardMix"
  | "difference"
  | "exclusion"
  | "subtract"
  | "divide"
  | "hue"
  | "saturation"
  | "color"
  | "luminosity";

export type MassFxRgb = [number, number, number];

export type MassFxContourPreset =
  | "linear"
  | "cone"
  | "coneInverted"
  | "coveDeep"
  | "coveShallow"
  | "gaussian"
  | "halfRound"
  | "ring"
  | "ringDouble"
  | "rollingSlopeDescending"
  | "roundedSteps"
  | "sawtooth1"
  | "custom";

export interface MassFxContourPoint {
  x: number;
  y: number;
  corner: boolean;
}

export interface MassFxContour {
  preset: MassFxContourPreset;
  points: MassFxContourPoint[];
}

export interface MassFxColorStop {
  location: number;
  /** Between this stop and the one before it, as Photoshop stores it. */
  midpoint: number;
  color: MassFxRgb;
}

export interface MassFxOpacityStop {
  location: number;
  midpoint: number;
  opacity: number;
}

export interface MassFxGradient {
  colorStops: MassFxColorStop[];
  opacityStops: MassFxOpacityStop[];
  smoothness: number;
}

export type MassFxGradientStyle =
  | "linear"
  | "radial"
  | "angle"
  | "reflected"
  | "diamond"
  | "shapeBurst";

export type MassFxGradientMethod = "perceptual" | "linear" | "classic" | "smooth" | "stripes";

export interface MassFxGradientFill {
  gradient: MassFxGradient;
  method: MassFxGradientMethod;
  reverse: boolean;
  dither: boolean;
  style: MassFxGradientStyle;
  alignWithLayer: boolean;
  angle: number;
  scale: number;
  offsetX: number;
  offsetY: number;
}

export type MassFxPatternKind =
  | "checker"
  | "dots"
  | "diagonalStripes"
  | "horizontalLines"
  | "verticalLines"
  | "grid"
  | "bricks"
  | "weave"
  | "noise"
  | "custom";

export interface MassFxPatternFill {
  pattern: MassFxPatternKind;
  /** Which pattern of the user "custom" is. Empty for every other pattern. */
  customId: string;
  angle: number;
  scale: number;
  linkWithLayer: boolean;
  offsetX: number;
  offsetY: number;
}

export interface MassFxShadowFields {
  enabled: boolean;
  blendMode: MassFxBlendMode;
  color: MassFxRgb;
  opacity: number;
  angle: number;
  useGlobalLight: boolean;
  distance: number;
  /** Spread of a drop shadow, Choke of an inner shadow. */
  spread: number;
  size: number;
  contour: MassFxContour;
  antiAliased: boolean;
  noise: number;
  layerKnocksOut: boolean;
}

export interface MassFxGlowFields {
  enabled: boolean;
  blendMode: MassFxBlendMode;
  opacity: number;
  noise: number;
  fill: "color" | "gradient";
  color: MassFxRgb;
  gradient: MassFxGradient;
  gradientMethod: MassFxGradientMethod;
  technique: "softer" | "precise";
  source: "center" | "edge";
  /** Spread of an outer glow, Choke of an inner glow. */
  spread: number;
  size: number;
  contour: MassFxContour;
  antiAliased: boolean;
  range: number;
  jitter: number;
}

export type MassFxBevelStyle =
  | "outerBevel"
  | "innerBevel"
  | "emboss"
  | "pillowEmboss"
  | "strokeEmboss";

export interface MassFxBevelFields {
  enabled: boolean;
  style: MassFxBevelStyle;
  technique: "smooth" | "chiselHard" | "chiselSoft";
  depth: number;
  direction: "up" | "down";
  size: number;
  soften: number;
  angle: number;
  altitude: number;
  useGlobalLight: boolean;
  glossContour: MassFxContour;
  glossAntiAliased: boolean;
  highlightMode: MassFxBlendMode;
  highlightColor: MassFxRgb;
  highlightOpacity: number;
  shadowMode: MassFxBlendMode;
  shadowColor: MassFxRgb;
  shadowOpacity: number;
  contourEnabled: boolean;
  contour: MassFxContour;
  contourAntiAliased: boolean;
  contourRange: number;
  textureEnabled: boolean;
  texture: MassFxPatternFill;
  textureDepth: number;
  textureInvert: boolean;
}

export interface MassFxSatinFields {
  enabled: boolean;
  blendMode: MassFxBlendMode;
  color: MassFxRgb;
  opacity: number;
  angle: number;
  distance: number;
  size: number;
  contour: MassFxContour;
  antiAliased: boolean;
  invert: boolean;
}

export interface MassFxColorOverlayFields {
  enabled: boolean;
  blendMode: MassFxBlendMode;
  color: MassFxRgb;
  opacity: number;
}

export interface MassFxGradientOverlayFields {
  enabled: boolean;
  blendMode: MassFxBlendMode;
  opacity: number;
  fill: MassFxGradientFill;
}

export interface MassFxPatternOverlayFields {
  enabled: boolean;
  blendMode: MassFxBlendMode;
  opacity: number;
  fill: MassFxPatternFill;
}

export interface MassFxStrokeFields {
  enabled: boolean;
  size: number;
  position: "outside" | "inside" | "center";
  blendMode: MassFxBlendMode;
  opacity: number;
  overprint: boolean;
  fillType: "color" | "gradient" | "pattern";
  color: MassFxRgb;
  gradient: MassFxGradientFill;
  pattern: MassFxPatternFill;
}

export type MassFxEffect =
  | ({ type: "bevelEmboss" } & MassFxBevelFields)
  | ({ type: "stroke" } & MassFxStrokeFields)
  | ({ type: "innerShadow" } & MassFxShadowFields)
  | ({ type: "innerGlow" } & MassFxGlowFields)
  | ({ type: "satin" } & MassFxSatinFields)
  | ({ type: "colorOverlay" } & MassFxColorOverlayFields)
  | ({ type: "gradientOverlay" } & MassFxGradientOverlayFields)
  | ({ type: "patternOverlay" } & MassFxPatternOverlayFields)
  | ({ type: "outerGlow" } & MassFxGlowFields)
  | ({ type: "dropShadow" } & MassFxShadowFields);

export type MassFxEffectKind = MassFxEffect["type"];

export type MassFxEffectOf<K extends MassFxEffectKind> = Extract<MassFxEffect, { type: K }>;

export interface MassFxBlendingOptions {
  blendMode: MassFxBlendMode;
  opacity: number;
  fillOpacity: number;
  channels: { r: boolean; g: boolean; b: boolean };
  blendInteriorEffectsAsGroup: boolean;
  transparencyShapesLayer: boolean;
}

export interface MassFxGlobalLight {
  angle: number;
  altitude: number;
}

export interface MassFxStyle {
  blending: MassFxBlendingOptions;
  globalLight: MassFxGlobalLight;
  /**
   * Photoshop composites the kinds in a fixed order whatever order this list is in. Rows of one
   * kind stack with the first on top.
   */
  effects: MassFxEffect[];
}

export type MassFxPixelArtMode = "auto" | "on" | "off";

/**
 * The kinds of sprite an icon is drawn from. The engine reads the kind from the frame's name;
 * a UFO's capsule counts as `extra`.
 */
export const MASS_FX_SPRITE_TYPES = ["primary", "secondary", "extra", "glow"] as const;
export type MassFxSpriteType = (typeof MASS_FX_SPRITE_TYPES)[number];

export interface MassFxOptions {
  style: MassFxStyle;
  scaleWithQuality: boolean;
  pixelArt: MassFxPixelArtMode;
  /** The sprites that get the style. The others stay as they are. */
  spriteTypes: Record<MassFxSpriteType, boolean>;
}

type MassFxDefaults = {
  options: MassFxOptions;
  effects: { [K in MassFxEffectKind]: MassFxEffectOf<K> };
  effectOrder: MassFxEffectKind[];
  maxInstances: Record<MassFxEffectKind, number>;
  blendModes: MassFxBlendMode[];
  contourPresets: Record<Exclude<MassFxContourPreset, "custom">, MassFxContourPoint[]>;
  contourOrder: Exclude<MassFxContourPreset, "custom">[];
  patterns: MassFxPatternKind[];
  limits: { sizePx: number; distancePx: number };
  iconFxMaxPx: number;
};

const DEFAULTS = defaultsJson as unknown as MassFxDefaults;

/** The effect kinds in the order of Photoshop's Layer Style dialog. */
export const MASS_FX_EFFECT_ORDER: readonly MassFxEffectKind[] = DEFAULTS.effectOrder;
/** Every blend mode in the order of Photoshop's menu. */
export const MASS_FX_BLEND_MODES: readonly MassFxBlendMode[] = DEFAULTS.blendModes;
export const MASS_FX_CONTOUR_PRESETS: readonly Exclude<MassFxContourPreset, "custom">[] =
  DEFAULTS.contourOrder;
/** The patterns the engine draws itself. The ones the user added are "custom". */
export const MASS_FX_PATTERNS: readonly MassFxPatternKind[] = DEFAULTS.patterns;
/** What a value goes back to when its slider is double-clicked. Read only: the app shares them. */
export const MASS_FX_EFFECT_DEFAULTS: Readonly<MassFxDefaults["effects"]> = DEFAULTS.effects;
export const MASS_FX_STYLE_DEFAULTS: Readonly<MassFxStyle> = DEFAULTS.options.style;

/** The two tools that edit a layer style. */
export type FxTool = "massFx" | "iconFx";

/** The largest values of the controls that are in pixels. */
export type FxLimits = {
  sizePx: number;
  distancePx: number;
  /** How far a pattern can be moved either way. */
  patternOffsetPx: number;
};

export const FX_LIMITS: Readonly<Record<FxTool, FxLimits>> = {
  massFx: { ...DEFAULTS.limits, patternOffsetPx: 512 },
  iconFx: {
    sizePx: DEFAULTS.iconFxMaxPx,
    distancePx: DEFAULTS.iconFxMaxPx,
    patternOffsetPx: DEFAULTS.iconFxMaxPx,
  },
};

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

export function maxMassFxInstances(kind: MassFxEffectKind): number {
  return DEFAULTS.maxInstances[kind] ?? 1;
}

export function defaultMassFxEffect<K extends MassFxEffectKind>(kind: K): MassFxEffectOf<K> {
  return clone(DEFAULTS.effects[kind]);
}

export function defaultMassFxOptions(): MassFxOptions {
  return clone(DEFAULTS.options);
}

/** The curve points of a contour: a preset's own, or the custom ones. */
export function massFxContourPoints(contour: MassFxContour): MassFxContourPoint[] {
  if (contour.preset === "custom") {
    return contour.points.length >= 2 ? contour.points : DEFAULTS.contourPresets.linear;
  }
  return DEFAULTS.contourPresets[contour.preset] ?? DEFAULTS.contourPresets.linear;
}

/** The largest input and output of a contour curve; both start at 0. */
const CONTOUR_MAX = 255;

/**
 * `points` with one more, in order of input. The new point goes where the curve has the most
 * room for it: the free input furthest from every point there is, the one nearer the middle when
 * two are as far. Its output is the height of the straight line between its neighbours.
 *
 * Two points cannot share an input (the engine keeps one of them), so a curve with a point at
 * every input comes back as it is.
 */
export function addMassFxContourPoint(points: MassFxContourPoint[]): MassFxContourPoint[] {
  const sorted = [...points].sort((a, b) => a.x - b.x);
  const taken = new Set(sorted.map((point) => point.x));
  const middle = Math.ceil(CONTOUR_MAX / 2);
  let best: { x: number; room: number } | null = null;
  for (let x = 0; x <= CONTOUR_MAX; x += 1) {
    if (taken.has(x)) {
      continue;
    }
    const room = sorted.reduce((least, point) => Math.min(least, Math.abs(point.x - x)), Infinity);
    const better =
      best === null ||
      room > best.room ||
      (room === best.room && Math.abs(x - middle) < Math.abs(best.x - middle));
    if (better) {
      best = { x, room };
    }
  }
  if (best === null) {
    return sorted;
  }
  const { x } = best;
  const lower = sorted.filter((point) => point.x < x);
  const before = lower.length > 0 ? lower[lower.length - 1] : undefined;
  const after = sorted.find((point) => point.x > x);
  const only = before ?? after;
  let y = middle;
  if (before && after) {
    y = before.y + ((after.y - before.y) * (x - before.x)) / (after.x - before.x);
  } else if (only) {
    y = only.y;
  }
  const added = { x, y: Math.min(CONTOUR_MAX, Math.max(0, Math.round(y))), corner: false };
  return [...sorted, added].sort((a, b) => a.x - b.x);
}

/** Where the ramp of a gradient ends, and where a midpoint lies unless it was moved. */
const RAMP_END = 100;
const RAMP_MIDDLE = 50;

const evenlySpread = (index: number, count: number, end: number): number =>
  count > 1 ? Math.round((index * end) / (count - 1)) : 0;

/**
 * What the values of a contour point go back to: the points spread evenly over the inputs, each
 * with the output a straight line has there.
 */
export function defaultMassFxContourPoint(
  points: readonly MassFxContourPoint[],
  index: number,
): Pick<MassFxContourPoint, "x" | "y"> {
  return { x: evenlySpread(index, points.length, CONTOUR_MAX), y: points[index]?.x ?? 0 };
}

/**
 * What the values of a gradient's stop go back to: the stops spread evenly over the ramp. The two
 * ends have the opacity of the gradient the effect starts with, and a stop between them is opaque
 * like one that was just added.
 */
export function defaultMassFxGradientStop(
  count: number,
  index: number,
  defaults: Readonly<MassFxGradient>,
): { location: number; midpoint: number; opacity: number } {
  const ends = defaults.opacityStops;
  const end = index === 0 ? ends[0] : index === count - 1 ? ends[ends.length - 1] : undefined;
  return {
    location: evenlySpread(index, count, RAMP_END),
    midpoint: RAMP_MIDDLE,
    opacity: end?.opacity ?? 100,
  };
}

export function countMassFxEffects(style: MassFxStyle, kind: MassFxEffectKind): number {
  return style.effects.filter((effect) => effect.type === kind).length;
}

export function canAddMassFxEffect(style: MassFxStyle, kind: MassFxEffectKind): boolean {
  return countMassFxEffects(style, kind) < maxMassFxInstances(kind);
}

export function hasEnabledMassFxEffect(style: MassFxStyle): boolean {
  return style.effects.some((effect) => effect.enabled);
}

/** True when a run would change something: an effect is on, or the blending is not the default. */
export function massFxStyleDoesSomething(style: MassFxStyle): boolean {
  return (
    hasEnabledMassFxEffect(style) ||
    JSON.stringify(style.blending) !== JSON.stringify(DEFAULTS.options.style.blending)
  );
}

/**
 * A preview says that it is being drawn only once one answer of the engine has taken this long.
 * A quicker answer just replaces the picture, so nothing blinks while a slider is dragged.
 */
export const MASS_FX_PREVIEW_BUSY_AFTER_MS = 200;

/** True when at least one kind of sprite gets the style. */
export function hasMassFxSpriteType(options: MassFxOptions): boolean {
  return MASS_FX_SPRITE_TYPES.some((type) => options.spriteTypes[type]);
}

export type MassFxEffectRow = {
  /** Position in `style.effects`. */
  index: number;
  effect: MassFxEffect;
  /** 1 for the first row of its kind, 2 for the next, and so on. */
  instance: number;
  /** How many rows of its kind the style holds. */
  instances: number;
};

/** The rows of a style as the dialog lists them: by kind, each kind's rows in list order. */
export function massFxEffectRows(style: MassFxStyle): MassFxEffectRow[] {
  const rows: MassFxEffectRow[] = [];
  for (const kind of MASS_FX_EFFECT_ORDER) {
    const indexes = style.effects
      .map((effect, index) => (effect.type === kind ? index : -1))
      .filter((index) => index >= 0);
    indexes.forEach((index, position) => {
      rows.push({
        index,
        effect: style.effects[index],
        instance: position + 1,
        instances: indexes.length,
      });
    });
  }
  return rows;
}

/**
 * A new row of `kind` with Photoshop's defaults, below the kind's other rows. Returns the style
 * unchanged when the kind is full.
 */
export function addMassFxEffect(
  style: MassFxStyle,
  kind: MassFxEffectKind,
): { style: MassFxStyle; index: number } {
  if (!canAddMassFxEffect(style, kind)) {
    return { style, index: style.effects.findIndex((effect) => effect.type === kind) };
  }
  const last = style.effects.reduce(
    (found, effect, index) => (effect.type === kind ? index : found),
    -1,
  );
  const at = last >= 0 ? last + 1 : style.effects.length;
  const effects = [...style.effects];
  effects.splice(at, 0, defaultMassFxEffect(kind));
  return { style: { ...style, effects }, index: at };
}

export function removeMassFxEffect(style: MassFxStyle, index: number): MassFxStyle {
  if (index < 0 || index >= style.effects.length) {
    return style;
  }
  return { ...style, effects: style.effects.filter((_, position) => position !== index) };
}

/**
 * Swaps a row with the next row of its kind above (`-1`) or below (`1`), which is what changes
 * how they stack. Returns the row's new position, or the old one when it cannot move.
 */
export function moveMassFxEffect(
  style: MassFxStyle,
  index: number,
  direction: -1 | 1,
): { style: MassFxStyle; index: number } {
  const effect = style.effects[index];
  if (!effect) {
    return { style, index };
  }
  let other = index + direction;
  while (other >= 0 && other < style.effects.length && style.effects[other].type !== effect.type) {
    other += direction;
  }
  if (other < 0 || other >= style.effects.length) {
    return { style, index };
  }
  const effects = [...style.effects];
  [effects[index], effects[other]] = [effects[other], effects[index]];
  return { style: { ...style, effects }, index: other };
}

/** The pattern an effect draws with, or `null` when it draws with none. */
export function massFxPatternInUse(effect: MassFxEffect): MassFxPatternFill | null {
  if (!effect.enabled) {
    return null;
  }
  switch (effect.type) {
    case "patternOverlay":
      return effect.fill;
    case "stroke":
      return effect.fillType === "pattern" ? effect.pattern : null;
    case "bevelEmboss":
      return effect.textureEnabled ? effect.texture : null;
    default:
      return null;
  }
}

/** The patterns of the user that the style draws with, by their ids. */
export function massFxCustomPatternIds(style: MassFxStyle): string[] {
  const ids = style.effects
    .map(massFxPatternInUse)
    .flatMap((fill) => (fill?.pattern === "custom" ? [fill.customId] : []));
  return [...new Set(ids)];
}

export function updateMassFxEffect(
  style: MassFxStyle,
  index: number,
  patch: Partial<MassFxEffect>,
): MassFxStyle {
  const current = style.effects[index];
  if (!current) {
    return style;
  }
  const effects = [...style.effects];
  effects[index] = { ...current, ...patch, type: current.type } as MassFxEffect;
  return { ...style, effects };
}

// ---------------------------------------------------------------------------------------------
// Reading a stored style

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * `raw` laid over `base`: a key keeps the stored value only when it has the type the default
 * has. Arrays are taken whole when every item passes `base[0]`'s shape.
 */
function overlay<T>(base: T, raw: unknown): T {
  if (Array.isArray(base)) {
    if (!Array.isArray(raw)) {
      return base;
    }
    if (base.length === 0) {
      // The only list that is empty by default: the points of a custom contour.
      return raw.filter(
        (item) =>
          isRecord(item) &&
          Number.isFinite(item.x) &&
          Number.isFinite(item.y) &&
          typeof item.corner === "boolean",
      ) as T;
    }
    const sample = base[0];
    if (typeof sample === "number") {
      const numbers = raw.filter((item): item is number => Number.isFinite(item));
      return (numbers.length === raw.length && raw.length === base.length ? numbers : base) as T;
    }
    return raw.map((item) => overlay(sample, item)) as T;
  }
  if (isRecord(base)) {
    if (!isRecord(raw)) {
      return base;
    }
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(base)) {
      out[key] = overlay(value, raw[key]);
    }
    return out as T;
  }
  return typeof raw === typeof base && raw !== null ? (raw as T) : base;
}

const CUSTOM_PATTERN_ID = /^[0-9a-f]{32}$/;

/** A stored pattern as one the engine knows, or the default one in its place. */
function knownPattern(fill: MassFxPatternFill, base: Readonly<MassFxPatternFill>): MassFxPatternFill {
  if (fill.pattern === "custom" && CUSTOM_PATTERN_ID.test(fill.customId)) {
    return fill;
  }
  const pattern = MASS_FX_PATTERNS.includes(fill.pattern) ? fill.pattern : base.pattern;
  return { ...fill, pattern, customId: "" };
}

/** `effect` with every pattern it holds, in use or not, passed through `change`. */
function mapMassFxPatterns(
  effect: MassFxEffect,
  change: (fill: MassFxPatternFill) => MassFxPatternFill,
): MassFxEffect {
  switch (effect.type) {
    case "patternOverlay":
      return { ...effect, fill: change(effect.fill) };
    case "stroke":
      return { ...effect, pattern: change(effect.pattern) };
    case "bevelEmboss":
      return { ...effect, texture: change(effect.texture) };
    default:
      return effect;
  }
}

/** A stored or imported value as usable options. Anything it does not hold is the default. */
export function sanitizeMassFxOptions(raw: unknown): MassFxOptions {
  const base = defaultMassFxOptions();
  if (!isRecord(raw)) {
    return base;
  }
  const options = overlay({ ...base, style: { ...base.style, effects: [] } }, raw);
  const pixelArt: MassFxPixelArtMode =
    options.pixelArt === "on" || options.pixelArt === "off" ? options.pixelArt : "auto";
  const rawEffects = isRecord(raw.style) && Array.isArray(raw.style.effects) ? raw.style.effects : [];
  const effects: MassFxEffect[] = [];
  const counts = new Map<MassFxEffectKind, number>();
  for (const item of rawEffects) {
    if (!isRecord(item) || typeof item.type !== "string") {
      continue;
    }
    const kind = item.type as MassFxEffectKind;
    if (!MASS_FX_EFFECT_ORDER.includes(kind)) {
      continue;
    }
    const count = counts.get(kind) ?? 0;
    if (count >= maxMassFxInstances(kind)) {
      continue;
    }
    counts.set(kind, count + 1);
    const effect = overlay(defaultMassFxEffect(kind) as MassFxEffect, item);
    effects.push(
      mapMassFxPatterns({ ...effect, type: kind } as MassFxEffect, (fill) =>
        knownPattern(fill, DEFAULTS.effects.patternOverlay.fill),
      ),
    );
  }
  return { ...options, pixelArt, style: { ...options.style, effects } };
}

/**
 * `options` as Icon FX uses them. It draws at the icon's own size, whatever the quality of its
 * sheet, and its pixel values end at `FX_LIMITS.iconFx`: a larger one, which a style saved before
 * that limit can hold, becomes the limit. The engine does the same with what it is sent.
 */
export function fitIconFxOptions(options: MassFxOptions): MassFxOptions {
  const limits = FX_LIMITS.iconFx;
  const furthest = limits.patternOffsetPx;
  const within = (offset: number): number => Math.min(furthest, Math.max(-furthest, offset));
  const effects = options.style.effects.map((effect) => {
    const fitted = mapMassFxPatterns(effect, (fill) => ({
      ...fill,
      offsetX: within(fill.offsetX),
      offsetY: within(fill.offsetY),
    }));
    return {
      ...fitted,
      ...("size" in fitted ? { size: Math.min(fitted.size, limits.sizePx) } : {}),
      ...("distance" in fitted ? { distance: Math.min(fitted.distance, limits.distancePx) } : {}),
    } as MassFxEffect;
  });
  return { ...options, scaleWithQuality: false, style: { ...options.style, effects } };
}

export function defaultIconFxOptions(): MassFxOptions {
  return fitIconFxOptions(defaultMassFxOptions());
}

/**
 * `options` with a saved style in place of theirs, as `tool` can use it. The style is a copy, so
 * the saved one never changes. What is not part of a style (which sprites get it, pixel art,
 * the scale of the sheets) stays as it is.
 */
export function massFxOptionsWithStyle(
  options: MassFxOptions,
  style: MassFxStyle,
  tool: FxTool,
): MassFxOptions {
  const next = sanitizeMassFxOptions({ ...options, style });
  return tool === "iconFx" ? fitIconFxOptions(next) : next;
}

/** Whether `tool` can use every value of the style as it is, and lowers none to its limits. */
export function massFxStyleFits(style: MassFxStyle, tool: FxTool): boolean {
  const styleIn = (of: FxTool): string =>
    JSON.stringify(massFxOptionsWithStyle(defaultMassFxOptions(), style, of).style);
  return styleIn(tool) === styleIn("massFx");
}

// ---------------------------------------------------------------------------------------------
// Undo and redo

export const MASS_FX_HISTORY_LIMIT = 100;

export type MassFxHistory = {
  past: MassFxOptions[];
  present: MassFxOptions;
  future: MassFxOptions[];
  /** What the last change was to, so that dragging one slider is one step. */
  lastKey: string | null;
};

export type MassFxHistoryAction =
  /** `chosen`: the user picked this style as a whole, so it is used even if it was there already. */
  | { type: "set"; options: MassFxOptions; key?: string; chosen?: boolean }
  | { type: "undo" }
  | { type: "redo" }
  | { type: "reset" }
  | { type: "settle" };

export function initialMassFxHistory(present: MassFxOptions = defaultMassFxOptions()): MassFxHistory {
  return { past: [], present, future: [], lastKey: null };
}

export function massFxHistoryReducer(
  state: MassFxHistory,
  action: MassFxHistoryAction,
): MassFxHistory {
  switch (action.type) {
    case "set": {
      if (JSON.stringify(action.options) === JSON.stringify(state.present)) {
        return state;
      }
      const key = action.key ?? null;
      // More of the change that was just made: the step it started stays the one to undo.
      if (key !== null && key === state.lastKey && state.past.length > 0) {
        return { ...state, present: action.options, future: [] };
      }
      return {
        past: [...state.past, state.present].slice(-MASS_FX_HISTORY_LIMIT),
        present: action.options,
        future: [],
        lastKey: key,
      };
    }
    case "undo": {
      const previous = state.past[state.past.length - 1];
      if (!previous) {
        return state;
      }
      return {
        past: state.past.slice(0, -1),
        present: previous,
        future: [state.present, ...state.future],
        lastKey: null,
      };
    }
    case "redo": {
      const next = state.future[0];
      if (!next) {
        return state;
      }
      return {
        past: [...state.past, state.present].slice(-MASS_FX_HISTORY_LIMIT),
        present: next,
        future: state.future.slice(1),
        lastKey: null,
      };
    }
    case "reset":
      return massFxHistoryReducer(state, { type: "set", options: defaultMassFxOptions() });
    case "settle":
      return state.lastKey === null ? state : { ...state, lastKey: null };
    default: {
      const _exhaustive: never = action;
      void _exhaustive;
      return state;
    }
  }
}

// ---------------------------------------------------------------------------------------------
// Keeping the style between sessions

export const MASS_FX_STORAGE_KEY = "texture-manager:mass-fx-options:v1";
/** The Icon Editor keeps a style of its own, so trying one on an icon leaves the pack's alone. */
export const ICON_FX_STORAGE_KEY = "texture-manager:icon-fx-options:v1";

export function loadStoredMassFxOptions(
  storage: Pick<Storage, "getItem"> | null,
  storageKey: string = MASS_FX_STORAGE_KEY,
): MassFxOptions {
  if (!storage) {
    return defaultMassFxOptions();
  }
  try {
    const text = storage.getItem(storageKey);
    return text ? sanitizeMassFxOptions(JSON.parse(text)) : defaultMassFxOptions();
  } catch {
    return defaultMassFxOptions();
  }
}

export function storeMassFxOptions(
  storage: Pick<Storage, "setItem"> | null,
  options: MassFxOptions,
  storageKey: string = MASS_FX_STORAGE_KEY,
): void {
  try {
    storage?.setItem(storageKey, JSON.stringify(options));
  } catch {
    // Storage full or unavailable: the style still lives for this session.
  }
}

// ---------------------------------------------------------------------------------------------
// Colours

export function massFxRgbToHex(color: MassFxRgb): string {
  return `#${color.map((channel) => Math.min(255, Math.max(0, Math.round(channel))).toString(16).padStart(2, "0")).join("")}`;
}

export function massFxHexToRgb(hex: string): MassFxRgb | null {
  const match = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!match) {
    return null;
  }
  const value = Number.parseInt(match[1], 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

/** A CSS gradient that reads like the ramp, for a swatch. The engine draws the real one. */
export function massFxGradientCss(gradient: MassFxGradient): string {
  const stops = [...gradient.colorStops].sort((a, b) => a.location - b.location);
  if (stops.length === 0) {
    return "transparent";
  }
  const parts = stops.map((stop) => `${massFxRgbToHex(stop.color)} ${stop.location}%`);
  return `linear-gradient(90deg, ${parts.join(", ")})`;
}
