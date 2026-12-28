/**
 * Menu Recolor hue-band mixer. Constants match `src-tauri/src/core/color.rs`.
 * Create Geode Buttons keeps its own whole-sprite preview path.
 */

export const NEUTRAL_SAT_MAX = 0.12;
export const GOLD_SAT_MIN = 0.28;
export const GOLD_CENTER_DEG = 42;
export const GOLD_RADIUS_DEG = 22;
export const CHROMATIC_RADIUS_DEG = 40;
/** Green sits between yellow and aqua, so its falloff is wider than the other bands. */
export const GREEN_RADIUS_DEG = 56;

export type BandId =
  | "red"
  | "orange"
  | "yellow"
  | "green"
  | "aqua"
  | "blue"
  | "purple"
  | "magenta"
  | "neutral"
  | "gold";

/** Lightroom Color Mixer hue centers (degrees). Keep in sync with `color.rs`. */
export const CHROMATIC_BANDS: ReadonlyArray<readonly [BandId, number]> = [
  ["red", 0],
  ["orange", 30],
  ["yellow", 60],
  ["green", 120],
  ["aqua", 180],
  ["blue", 225],
  ["purple", 285],
  ["magenta", 330],
];

export const ALL_BANDS: readonly BandId[] = [
  "red",
  "orange",
  "yellow",
  "green",
  "aqua",
  "blue",
  "purple",
  "magenta",
  "neutral",
  "gold",
];

export type BandDelta = {
  hueDeg: number;
  satDelta: number;
  valDelta: number;
  /**
   * Symmetric falloff used when a side is unset.
   * Missing or below 8 uses the built-in width.
   */
  radiusDeg?: number;
  /** Falloff toward lower hues. Missing or below 8 uses `radiusDeg`. */
  radiusLowDeg?: number;
  /** Falloff toward higher hues. Missing or below 8 uses `radiusDeg`. */
  radiusHighDeg?: number;
};

export function defaultBandRadiusDeg(id: BandId): number {
  if (id === "green") {
    return GREEN_RADIUS_DEG;
  }
  return CHROMATIC_RADIUS_DEG;
}

export function clampBandRadiusDeg(id: BandId, value: number | undefined): number {
  if (value == null || !Number.isFinite(value) || value < 8) {
    return defaultBandRadiusDeg(id);
  }
  return Math.min(90, Math.max(8, value));
}

/** One side of a band. An unset side keeps the symmetric `radiusDeg` width. */
export function clampBandRadiusSide(
  id: BandId,
  side: number | undefined,
  radiusDeg: number | undefined,
): number {
  if (side != null && Number.isFinite(side) && side >= 8) {
    return Math.min(90, Math.max(8, side));
  }
  return clampBandRadiusDeg(id, radiusDeg);
}

export type ColorRecipe = {
  bands: Record<BandId, BandDelta>;
  locks: { neutral: boolean; gold: boolean };
  /** Point Color hook. This pass always stores an empty list and does not apply it. */
  points: [];
};

export function zeroBand(): BandDelta {
  return {
    hueDeg: 0,
    satDelta: 0,
    valDelta: 0,
    radiusDeg: CHROMATIC_RADIUS_DEG,
    radiusLowDeg: CHROMATIC_RADIUS_DEG,
    radiusHighDeg: CHROMATIC_RADIUS_DEG,
  };
}

export function identityRecipe(): ColorRecipe {
  const bands = {} as Record<BandId, BandDelta>;
  for (const band of ALL_BANDS) {
    const radius = defaultBandRadiusDeg(band);
    bands[band] = { ...zeroBand(), radiusDeg: radius, radiusLowDeg: radius, radiusHighDeg: radius };
  }
  return {
    bands,
    locks: { neutral: true, gold: true },
    points: [],
  };
}

export function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

export function rgbToHsv(r: number, g: number, b: number): [number, number, number] {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  const v = max;
  const s = max <= 1e-6 ? 0 : delta / max;
  let h = 0;
  if (delta > 1e-6) {
    if (max === r) {
      h = ((g - b) / delta) % 6;
    } else if (max === g) {
      h = (b - r) / delta + 2;
    } else {
      h = (r - g) / delta + 4;
    }
  }
  h /= 6;
  if (h < 0) {
    h += 1;
  }
  return [h, s, v];
}

export function hsvToRgb(h: number, s: number, v: number): [number, number, number] {
  const h6 = Math.max(0, (h - Math.floor(h)) * 6);
  const i = Math.floor(h6);
  const f = h6 - i;
  const p = v * (1 - s);
  const q = v * (1 - f * s);
  const t = v * (1 - (1 - f) * s);
  switch (i) {
    case 0:
      return [v, t, p];
    case 1:
      return [q, v, p];
    case 2:
      return [p, v, t];
    case 3:
      return [p, q, v];
    case 4:
      return [t, p, v];
    default:
      return [v, p, q];
  }
}

/** Same Value curve as Create Geode Buttons `apply_value_delta_rgb`. */
export function applyValueDeltaRgb(
  r: number,
  g: number,
  b: number,
  valDelta: number,
): [number, number, number] {
  const d = clamp01(Math.abs(valDelta));
  if (valDelta >= 0) {
    return [r + (1 - r) * d, g + (1 - g) * d, b + (1 - b) * d];
  }
  return [r * (1 - d), g * (1 - d), b * (1 - d)];
}

function smoothstep01(t: number): number {
  const clamped = clamp01(t);
  return clamped * clamped * (3 - 2 * clamped);
}

function signedHueDelta(hue: number, center: number): number {
  let delta = hue - center;
  delta -= Math.round(delta);
  return delta;
}

function hueWeight(hue: number, center: number, radiusLow: number, radiusHigh: number): number {
  const delta = signedHueDelta(hue, center);
  const radius = delta < 0 ? radiusLow : radiusHigh;
  if (radius <= 1e-6) {
    return 0;
  }
  const dist = Math.abs(delta);
  if (dist >= radius) {
    return 0;
  }
  return smoothstep01(1 - dist / radius);
}

function weightedChromatic(hue: number, recipe: ColorRecipe): [number, number, number] {
  let hueDeg = 0;
  let satDelta = 0;
  let valDelta = 0;
  let sum = 0;
  for (const [id, centerDeg] of CHROMATIC_BANDS) {
    const bandDelta = recipe.bands[id];
    const low = clampBandRadiusSide(id, bandDelta.radiusLowDeg, bandDelta.radiusDeg) / 360;
    const high = clampBandRadiusSide(id, bandDelta.radiusHighDeg, bandDelta.radiusDeg) / 360;
    const weight = hueWeight(hue, centerDeg / 360, low, high);
    if (weight <= 0) {
      continue;
    }
    const delta = recipe.bands[id];
    hueDeg += weight * delta.hueDeg;
    satDelta += weight * delta.satDelta;
    valDelta += weight * delta.valDelta;
    sum += weight;
  }
  if (sum <= 1e-6) {
    return [0, 0, 0];
  }
  return [hueDeg / sum, satDelta / sum, valDelta / sum];
}

function mixedDeltas(
  r: number,
  g: number,
  b: number,
  recipe: ColorRecipe,
  strength: number,
): [number, number, number] | null {
  const [h, s] = rgbToHsv(r, g, b);
  let hueDeg: number;
  let satDelta: number;
  let valDelta: number;
  if (s <= NEUTRAL_SAT_MAX) {
    const neutral = recipe.bands.neutral;
    if (recipe.locks.neutral) {
      hueDeg = 0;
      satDelta = 0;
      valDelta = neutral.valDelta;
    } else {
      hueDeg = neutral.hueDeg;
      satDelta = neutral.satDelta;
      valDelta = neutral.valDelta;
    }
  } else {
    const [ch, cs, cv] = weightedChromatic(h, recipe);
    const goldM =
      s >= GOLD_SAT_MIN
        ? hueWeight(h, GOLD_CENTER_DEG / 360, GOLD_RADIUS_DEG / 360, GOLD_RADIUS_DEG / 360)
        : 0;
    if (recipe.locks.gold) {
      const scale = 1 - goldM;
      hueDeg = ch * scale;
      satDelta = cs * scale;
      valDelta = cv * scale;
    } else {
      const gold = recipe.bands.gold;
      const keep = 1 - goldM;
      hueDeg = ch * keep + gold.hueDeg * goldM;
      satDelta = cs * keep + gold.satDelta * goldM;
      valDelta = cv * keep + gold.valDelta * goldM;
    }
  }
  hueDeg *= strength;
  satDelta *= strength;
  valDelta *= strength;
  if (Math.abs(hueDeg) < 1e-6 && Math.abs(satDelta) < 1e-6 && Math.abs(valDelta) < 1e-6) {
    return null;
  }
  return [hueDeg, satDelta, valDelta];
}

export function applyColorRecipeToRgba(
  r: number,
  g: number,
  b: number,
  a: number,
  recipe: ColorRecipe,
  strength: number,
): [number, number, number, number] {
  const scaled = clamp01(strength);
  if (a === 0 || scaled <= 1e-6) {
    return [r, g, b, a];
  }
  const rf = r / 255;
  const gf = g / 255;
  const bf = b / 255;
  const mixed = mixedDeltas(rf, gf, bf, recipe, scaled);
  if (!mixed) {
    return [r, g, b, a];
  }
  const [hueDeg, satDelta, valDelta] = mixed;
  const [h, s, v] = rgbToHsv(rf, gf, bf);
  const nh = (((h + hueDeg / 360) % 1) + 1) % 1;
  const ns = clamp01(s + satDelta);
  const nv = clamp01(v);
  const [nr, ng, nb] = hsvToRgb(nh, ns, nv);
  const [vr, vg, vb] = applyValueDeltaRgb(clamp01(nr), clamp01(ng), clamp01(nb), valDelta);
  return [
    Math.round(clamp01(vr) * 255),
    Math.round(clamp01(vg) * 255),
    Math.round(clamp01(vb) * 255),
    a,
  ];
}

/** The numbers of a recipe, prepared once for many colors. */
type PreparedRecipe = {
  strength: number;
  /** Per chromatic band: center and widths as a part of the hue circle, then the deltas. */
  centers: Float64Array;
  lows: Float64Array;
  highs: Float64Array;
  hueDegs: Float64Array;
  satDeltas: Float64Array;
  valDeltas: Float64Array;
  neutral: BandDelta;
  gold: BandDelta;
};

const NO_DELTA: BandDelta = { hueDeg: 0, satDelta: 0, valDelta: 0 };

function prepareRecipe(recipe: ColorRecipe, strength: number): PreparedRecipe {
  const perBand = (value: (id: BandId, delta: BandDelta, centerDeg: number) => number) =>
    Float64Array.from(CHROMATIC_BANDS, ([id, centerDeg]) => value(id, recipe.bands[id], centerDeg));
  return {
    strength: clamp01(strength),
    centers: perBand((_id, _delta, centerDeg) => centerDeg / 360),
    lows: perBand((id, d) => clampBandRadiusSide(id, d.radiusLowDeg, d.radiusDeg) / 360),
    highs: perBand((id, d) => clampBandRadiusSide(id, d.radiusHighDeg, d.radiusDeg) / 360),
    hueDegs: perBand((_id, delta) => delta.hueDeg),
    satDeltas: perBand((_id, delta) => delta.satDelta),
    valDeltas: perBand((_id, delta) => delta.valDelta),
    neutral: recipe.locks.neutral
      ? { ...NO_DELTA, valDelta: recipe.bands.neutral.valDelta }
      : recipe.bands.neutral,
    gold: recipe.locks.gold ? NO_DELTA : recipe.bands.gold,
  };
}

/**
 * `applyColorRecipeToRgba` for one opaque 0xRRGGBB color, without an array per step: a slider
 * drag computes hundreds of thousands of colors per frame. The arithmetic and its order are the
 * same, so the results are identical (checked by a test).
 */
function recolorPacked(color: number, recipe: PreparedRecipe): number {
  const { strength } = recipe;
  if (strength <= 1e-6) {
    return color;
  }
  const r = (color >> 16) / 255;
  const g = ((color >> 8) & 255) / 255;
  const b = (color & 255) / 255;

  const v = Math.max(r, g, b);
  const range = v - Math.min(r, g, b);
  const s = v <= 1e-6 ? 0 : range / v;
  let h = 0;
  if (range > 1e-6) {
    if (v === r) {
      h = ((g - b) / range) % 6;
    } else if (v === g) {
      h = (b - r) / range + 2;
    } else {
      h = (r - g) / range + 4;
    }
  }
  h /= 6;
  if (h < 0) {
    h += 1;
  }

  let hueDeg = 0;
  let satDelta = 0;
  let valDelta = 0;
  if (s <= NEUTRAL_SAT_MAX) {
    ({ hueDeg, satDelta, valDelta } = recipe.neutral);
  } else {
    const { centers, lows, highs, hueDegs, satDeltas, valDeltas } = recipe;
    let sum = 0;
    for (let band = 0; band < centers.length; band += 1) {
      const weight = hueWeight(h, centers[band], lows[band], highs[band]);
      if (weight > 0) {
        hueDeg += weight * hueDegs[band];
        satDelta += weight * satDeltas[band];
        valDelta += weight * valDeltas[band];
        sum += weight;
      }
    }
    if (sum <= 1e-6) {
      hueDeg = 0;
      satDelta = 0;
      valDelta = 0;
    } else {
      hueDeg /= sum;
      satDelta /= sum;
      valDelta /= sum;
    }
    const goldM =
      s >= GOLD_SAT_MIN
        ? hueWeight(h, GOLD_CENTER_DEG / 360, GOLD_RADIUS_DEG / 360, GOLD_RADIUS_DEG / 360)
        : 0;
    const keep = 1 - goldM;
    const { gold } = recipe;
    hueDeg = hueDeg * keep + gold.hueDeg * goldM;
    satDelta = satDelta * keep + gold.satDelta * goldM;
    valDelta = valDelta * keep + gold.valDelta * goldM;
  }
  hueDeg *= strength;
  satDelta *= strength;
  valDelta *= strength;
  if (Math.abs(hueDeg) < 1e-6 && Math.abs(satDelta) < 1e-6 && Math.abs(valDelta) < 1e-6) {
    return color;
  }

  const h6 = ((((h + hueDeg / 360) % 1) + 1) % 1) * 6;
  const ns = clamp01(s + satDelta);
  const sector = Math.floor(h6);
  const f = h6 - sector;
  const p = v * (1 - ns);
  const q = v * (1 - f * ns);
  const t = v * (1 - (1 - f) * ns);
  let nr = v;
  let ng = p;
  let nb = q;
  if (sector === 0) {
    ng = t;
    nb = p;
  } else if (sector === 1) {
    nr = q;
    ng = v;
    nb = p;
  } else if (sector === 2) {
    nr = p;
    ng = v;
    nb = t;
  } else if (sector === 3) {
    nr = p;
    ng = q;
    nb = v;
  } else if (sector === 4) {
    nr = t;
    ng = p;
    nb = v;
  }
  const amount = clamp01(Math.abs(valDelta));
  const lighter = valDelta >= 0;
  return (
    (channelByte(nr, amount, lighter) << 16) |
    (channelByte(ng, amount, lighter) << 8) |
    channelByte(nb, amount, lighter)
  );
}

function channelByte(value: number, amount: number, lighter: boolean): number {
  const base = clamp01(value);
  const moved = lighter ? base + (1 - base) * amount : base * (1 - amount);
  return Math.round(clamp01(moved) * 255);
}

/** Colors remembered per recipe, 2^13. Previews are at most 72 x 72 pixels. */
const COLOR_MEMO_BITS = 13;
const COLOR_MEMO_SLOTS = 1 << COLOR_MEMO_BITS;
/** 2^32 / golden ratio: spreads neighbouring colors over the slots. */
const COLOR_MEMO_HASH = 0x9e3779b1;

/** Result per color of the recipe that was used last. All tiles of a grid share the recipe. */
const colorMemo = {
  recipeKey: "",
  recipe: null as PreparedRecipe | null,
  /** 0xRRGGBB, or -1 for an empty slot. */
  colors: new Int32Array(COLOR_MEMO_SLOTS).fill(-1),
  results: new Int32Array(COLOR_MEMO_SLOTS),
};

/**
 * In-place RGBA bytes. Used by the virtualized grid preview. The result depends on the color
 * alone, so each color is computed once per recipe (as in `color.rs`).
 */
export function applyColorRecipeToBytes(
  bytes: Uint8ClampedArray,
  recipe: ColorRecipe,
  strength: number,
): void {
  // By content: a caller may change the recipe object it passed before.
  const recipeKey = `${strength}|${JSON.stringify(recipe)}`;
  let prepared = colorMemo.recipe;
  if (!prepared || colorMemo.recipeKey !== recipeKey) {
    prepared = prepareRecipe(recipe, strength);
    colorMemo.recipe = prepared;
    colorMemo.recipeKey = recipeKey;
    colorMemo.colors.fill(-1);
  }
  const { colors, results } = colorMemo;
  for (let index = 0; index + 3 < bytes.length; index += 4) {
    if (bytes[index + 3] === 0) {
      continue;
    }
    const color = (bytes[index] << 16) | (bytes[index + 1] << 8) | bytes[index + 2];
    const slot = Math.imul(color, COLOR_MEMO_HASH) >>> (32 - COLOR_MEMO_BITS);
    if (colors[slot] !== color) {
      colors[slot] = color;
      results[slot] = recolorPacked(color, prepared);
    }
    const result = results[slot];
    bytes[index] = result >> 16;
    bytes[index + 1] = (result >> 8) & 255;
    bytes[index + 2] = result & 255;
  }
}
