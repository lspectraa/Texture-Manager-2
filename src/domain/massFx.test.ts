import { describe, expect, it } from "vitest";
import en from "../i18n/locales/en";
import {
  FX_LIMITS,
  ICON_FX_STORAGE_KEY,
  MASS_FX_EFFECT_DEFAULTS,
  MASS_FX_BLEND_MODES,
  MASS_FX_CONTOUR_PRESETS,
  MASS_FX_EFFECT_ORDER,
  MASS_FX_HISTORY_LIMIT,
  MASS_FX_PATTERNS,
  MASS_FX_SPRITE_TYPES,
  MASS_FX_STORAGE_KEY,
  addMassFxContourPoint,
  addMassFxEffect,
  canAddMassFxEffect,
  countMassFxEffects,
  defaultIconFxOptions,
  defaultMassFxContourPoint,
  defaultMassFxEffect,
  defaultMassFxGradientStop,
  defaultMassFxOptions,
  fitIconFxOptions,
  hasMassFxSpriteType,
  initialMassFxHistory,
  loadStoredMassFxOptions,
  massFxContourPoints,
  massFxCustomPatternIds,
  massFxEffectRows,
  massFxGradientCss,
  massFxHexToRgb,
  massFxHistoryReducer,
  massFxOptionsWithStyle,
  massFxPatternInUse,
  massFxRgbToHex,
  massFxStyleDoesSomething,
  massFxStyleFits,
  maxMassFxInstances,
  moveMassFxEffect,
  removeMassFxEffect,
  sanitizeMassFxOptions,
  storeMassFxOptions,
  updateMassFxEffect,
  type MassFxEffectKind,
  type MassFxHistory,
  type MassFxOptions,
  type MassFxStyle,
} from "./massFx";

function styleWith(...kinds: MassFxEffectKind[]): MassFxStyle {
  return kinds.reduce(
    (style, kind) => addMassFxEffect(style, kind).style,
    defaultMassFxOptions().style,
  );
}

function withStroke(size: number): MassFxOptions {
  const options = defaultMassFxOptions();
  return {
    ...options,
    style: { ...options.style, effects: [{ ...defaultMassFxEffect("stroke"), size }] },
  };
}

describe("Mass FX defaults", () => {
  it("lists the ten effects in the order of the Layer Style dialog", () => {
    expect(MASS_FX_EFFECT_ORDER).toEqual([
      "bevelEmboss",
      "stroke",
      "innerShadow",
      "innerGlow",
      "satin",
      "colorOverlay",
      "gradientOverlay",
      "patternOverlay",
      "outerGlow",
      "dropShadow",
    ]);
  });

  it("allows ten of the effects Photoshop lets you add again, and one of the others", () => {
    const multiple = MASS_FX_EFFECT_ORDER.filter((kind) => maxMassFxInstances(kind) > 1);
    expect(multiple).toEqual([
      "stroke",
      "innerShadow",
      "colorOverlay",
      "gradientOverlay",
      "dropShadow",
    ]);
    for (const kind of multiple) {
      expect(maxMassFxInstances(kind)).toBe(10);
    }
    expect(maxMassFxInstances("bevelEmboss")).toBe(1);
    expect(maxMassFxInstances("outerGlow")).toBe(1);
  });

  it("starts with no effects, the default blending and Photoshop's global light", () => {
    const options = defaultMassFxOptions();
    expect(options.style.effects).toEqual([]);
    expect(options.style.blending).toMatchObject({
      blendMode: "normal",
      opacity: 100,
      fillOpacity: 100,
      channels: { r: true, g: true, b: true },
      blendInteriorEffectsAsGroup: false,
      transparencyShapesLayer: true,
    });
    expect(options.style.globalLight).toEqual({ angle: 90, altitude: 30 });
    expect(options).toMatchObject({ scaleWithQuality: true, pixelArt: "auto" });
    expect(massFxStyleDoesSomething(options.style)).toBe(false);
  });

  it("styles the primary sprites only until another type is switched on", () => {
    const options = defaultMassFxOptions();
    expect(options.spriteTypes).toEqual({
      primary: true,
      secondary: false,
      extra: false,
      glow: false,
    });
    expect(Object.keys(options.spriteTypes).sort()).toEqual([...MASS_FX_SPRITE_TYPES].sort());
    expect(hasMassFxSpriteType(options)).toBe(true);
    options.spriteTypes.primary = false;
    expect(hasMassFxSpriteType(options)).toBe(false);
    options.spriteTypes.glow = true;
    expect(hasMassFxSpriteType(options)).toBe(true);
  });

  it("gives every effect Photoshop's defaults", () => {
    expect(defaultMassFxEffect("dropShadow")).toMatchObject({
      enabled: true,
      blendMode: "multiply",
      color: [0, 0, 0],
      opacity: 35,
      useGlobalLight: true,
      distance: 3,
      spread: 0,
      size: 7,
      layerKnocksOut: true,
    });
    expect(defaultMassFxEffect("outerGlow")).toMatchObject({
      blendMode: "screen",
      opacity: 35,
      technique: "softer",
      size: 7,
      range: 50,
    });
    expect(defaultMassFxEffect("bevelEmboss")).toMatchObject({
      style: "innerBevel",
      technique: "smooth",
      depth: 100,
      direction: "up",
      size: 7,
      soften: 0,
      highlightMode: "screen",
      highlightOpacity: 50,
      shadowMode: "multiply",
      shadowOpacity: 50,
    });
    expect(defaultMassFxEffect("stroke")).toMatchObject({
      size: 3,
      position: "outside",
      blendMode: "normal",
      opacity: 100,
      fillType: "color",
    });
    expect(defaultMassFxEffect("satin")).toMatchObject({
      blendMode: "multiply",
      opacity: 50,
      angle: 19,
      distance: 11,
      size: 14,
      invert: true,
    });
  });

  it("hands out copies, so that editing one row never changes the defaults", () => {
    const first = defaultMassFxEffect("stroke");
    first.color[0] = 99;
    first.gradient.gradient.colorStops.pop();
    expect(defaultMassFxEffect("stroke").color[0]).not.toBe(99);
    expect(defaultMassFxEffect("stroke").gradient.gradient.colorStops).toHaveLength(2);
  });

  it("has a name in the app for every effect, blend mode, contour and pattern of the engine", () => {
    const texts = en.tools.massFx;
    expect(Object.keys(texts.effects).sort()).toEqual([...MASS_FX_EFFECT_ORDER].sort());
    expect(Object.keys(texts.blendModes).sort()).toEqual([...MASS_FX_BLEND_MODES].sort());
    expect(MASS_FX_BLEND_MODES).toHaveLength(27);
    expect(Object.keys(texts.contours).sort()).toEqual([...MASS_FX_CONTOUR_PRESETS, "custom"].sort());
    expect(Object.keys(texts.patterns).sort()).toEqual([...MASS_FX_PATTERNS].sort());
  });

  it("draws a preset contour from the engine's points and a custom one from its own", () => {
    expect(massFxContourPoints({ preset: "linear", points: [] })).toEqual([
      { x: 0, y: 0, corner: true },
      { x: 255, y: 255, corner: true },
    ]);
    const own = [
      { x: 0, y: 255, corner: true },
      { x: 255, y: 0, corner: true },
    ];
    expect(massFxContourPoints({ preset: "custom", points: own })).toEqual(own);
    // A custom contour with too few points falls back to the straight line.
    expect(massFxContourPoints({ preset: "custom", points: own.slice(0, 1) })).toHaveLength(2);
  });

  it("adds a contour point where no point is, so the engine keeps every one", () => {
    // The engine keeps one point for each input, so a new point must never share one.
    const inputs = (points: { x: number }[]): number[] => points.map((point) => point.x);
    const distinct = (points: { x: number }[]): boolean =>
      new Set(inputs(points)).size === points.length;

    // On a straight line the new point is in the middle, on the line.
    const line = massFxContourPoints({ preset: "linear", points: [] });
    expect(addMassFxContourPoint(line)).toEqual([
      { x: 0, y: 0, corner: true },
      { x: 128, y: 128, corner: false },
      { x: 255, y: 255, corner: true },
    ]);

    // Every curve the tool offers takes ten more points, one at a time, and loses none of them.
    const withMiddle = MASS_FX_CONTOUR_PRESETS.filter((preset) =>
      massFxContourPoints({ preset, points: [] }).some((point) => point.x === 128),
    );
    expect(withMiddle.length).toBeGreaterThan(0);
    for (const preset of MASS_FX_CONTOUR_PRESETS) {
      let points = massFxContourPoints({ preset, points: [] }).map((point) => ({ ...point }));
      const start = points.length;
      for (let added = 1; added <= 10; added += 1) {
        const next = addMassFxContourPoint(points);
        expect(next).toHaveLength(start + added);
        expect(distinct(next)).toBe(true);
        expect(inputs(next)).toEqual([...inputs(next)].sort((a, b) => a - b));
        for (const point of points) {
          expect(next).toContainEqual(point);
        }
        for (const point of next) {
          expect(Number.isInteger(point.x) && point.x >= 0 && point.x <= 255).toBe(true);
          expect(Number.isInteger(point.y) && point.y >= 0 && point.y <= 255).toBe(true);
        }
        points = next;
      }
    }

    // The new point is on the straight line between its neighbours, in the widest gap.
    const cone = [
      { x: 0, y: 0, corner: true },
      { x: 128, y: 255, corner: true },
      { x: 255, y: 0, corner: true },
    ];
    expect(addMassFxContourPoint(cone)).toContainEqual({ x: 64, y: 128, corner: false });

    // A curve with a point at every input has no room, and comes back whole.
    const full = Array.from({ length: 256 }, (_, x) => ({ x, y: x, corner: false }));
    expect(addMassFxContourPoint(full)).toEqual(full);
  });
});

describe("Mass FX effect list", () => {
  it("adds a row below the other rows of its kind", () => {
    const style = styleWith("dropShadow", "stroke", "dropShadow");
    expect(style.effects.map((effect) => effect.type)).toEqual([
      "dropShadow",
      "dropShadow",
      "stroke",
    ]);
    const added = addMassFxEffect(style, "stroke");
    expect(added.index).toBe(3);
    expect(added.style.effects[3]).toEqual(defaultMassFxEffect("stroke"));
  });

  it("refuses a second row of a single-use effect and an eleventh of the others", () => {
    const glow = styleWith("outerGlow");
    expect(canAddMassFxEffect(glow, "outerGlow")).toBe(false);
    expect(addMassFxEffect(glow, "outerGlow")).toEqual({ style: glow, index: 0 });

    const strokes = styleWith(...Array<MassFxEffectKind>(10).fill("stroke"));
    expect(countMassFxEffects(strokes, "stroke")).toBe(10);
    expect(canAddMassFxEffect(strokes, "stroke")).toBe(false);
    expect(addMassFxEffect(strokes, "stroke").style).toBe(strokes);
  });

  it("lists the rows by kind in dialog order, whatever order they were added in", () => {
    const style = styleWith("dropShadow", "bevelEmboss", "stroke", "stroke", "innerGlow");
    const rows = massFxEffectRows(style);
    expect(rows.map((row) => row.effect.type)).toEqual([
      "bevelEmboss",
      "stroke",
      "stroke",
      "innerGlow",
      "dropShadow",
    ]);
    expect(rows.map((row) => [row.instance, row.instances])).toEqual([
      [1, 1],
      [1, 2],
      [2, 2],
      [1, 1],
      [1, 1],
    ]);
    for (const row of rows) {
      expect(style.effects[row.index]).toBe(row.effect);
    }
  });

  it("moves a row past the next row of its own kind only", () => {
    let style = styleWith("stroke", "dropShadow", "stroke");
    style = updateMassFxEffect(style, 0, { size: 1 });
    style = updateMassFxEffect(style, 1, { size: 2 });
    // effects: stroke(1), stroke(2), dropShadow
    const down = moveMassFxEffect(style, 0, 1);
    expect(down.index).toBe(1);
    expect(down.style.effects.map((effect) => ("size" in effect ? effect.size : null))).toEqual([
      2, 1, 7,
    ]);
    // The last stroke has no stroke below it: the drop shadow is not in its way, and it stays.
    expect(moveMassFxEffect(style, 1, 1)).toEqual({ style, index: 1 });
    expect(moveMassFxEffect(style, 0, -1)).toEqual({ style, index: 0 });
    expect(moveMassFxEffect(style, 9, 1)).toEqual({ style, index: 9 });
  });

  it("changes one row and never its kind", () => {
    const style = styleWith("stroke", "dropShadow");
    const next = updateMassFxEffect(style, 0, {
      size: 12,
      type: "dropShadow",
    } as Partial<(typeof style.effects)[number]>);
    expect(next.effects[0]).toMatchObject({ type: "stroke", size: 12 });
    expect(next.effects[1]).toBe(style.effects[1]);
    expect(updateMassFxEffect(style, 5, { enabled: false })).toBe(style);
  });

  it("removes one row", () => {
    const style = styleWith("stroke", "dropShadow");
    expect(removeMassFxEffect(style, 0).effects.map((effect) => effect.type)).toEqual([
      "dropShadow",
    ]);
    expect(removeMassFxEffect(style, 7)).toBe(style);
  });

  it("knows when a run would change the icons", () => {
    const options = defaultMassFxOptions();
    expect(massFxStyleDoesSomething(options.style)).toBe(false);
    const off = updateMassFxEffect(styleWith("stroke"), 0, { enabled: false });
    expect(massFxStyleDoesSomething(off)).toBe(false);
    expect(massFxStyleDoesSomething(styleWith("stroke"))).toBe(true);
    expect(
      massFxStyleDoesSomething({
        ...options.style,
        blending: { ...options.style.blending, opacity: 50 },
      }),
    ).toBe(true);
  });
});

describe("a stored Mass FX style", () => {
  it("comes back as it was saved", () => {
    const options = withStroke(9);
    options.style.effects.push({
      ...defaultMassFxEffect("bevelEmboss"),
      glossContour: {
        preset: "custom",
        points: [
          { x: 0, y: 0, corner: false },
          { x: 100, y: 200, corner: true },
          { x: 255, y: 255, corner: false },
        ],
      },
    });
    options.pixelArt = "on";
    options.scaleWithQuality = false;
    expect(sanitizeMassFxOptions(JSON.parse(JSON.stringify(options)))).toEqual(options);
  });

  it("fills in what an older or damaged style does not hold", () => {
    const options = sanitizeMassFxOptions({
      pixelArt: "sometimes",
      scaleWithQuality: "yes",
      style: {
        blending: { opacity: 40, blendMode: 7 },
        effects: [
          { type: "stroke", size: 5, color: [1, 2] },
          { type: "lensFlare", size: 5 },
          "stroke",
          { type: "outerGlow" },
          { type: "outerGlow", size: 99 },
        ],
      },
    });
    expect(options.pixelArt).toBe("auto");
    expect(options.scaleWithQuality).toBe(true);
    expect(options.style.blending).toMatchObject({ opacity: 40, blendMode: "normal" });
    expect(options.style.effects.map((effect) => effect.type)).toEqual(["stroke", "outerGlow"]);
    expect(options.style.effects[0]).toEqual({ ...defaultMassFxEffect("stroke"), size: 5 });
    expect(options.style.effects[1]).toEqual(defaultMassFxEffect("outerGlow"));
  });

  it("is the default style when nothing usable is stored", () => {
    expect(sanitizeMassFxOptions(null)).toEqual(defaultMassFxOptions());
    expect(sanitizeMassFxOptions("style")).toEqual(defaultMassFxOptions());
    expect(sanitizeMassFxOptions([])).toEqual(defaultMassFxOptions());
  });

  it("is kept between sessions under its own key", () => {
    const saved = new Map<string, string>();
    const storage = {
      getItem: (key: string) => saved.get(key) ?? null,
      setItem: (key: string, value: string) => void saved.set(key, value),
    };
    expect(loadStoredMassFxOptions(storage)).toEqual(defaultMassFxOptions());
    storeMassFxOptions(storage, withStroke(4));
    expect([...saved.keys()]).toEqual([MASS_FX_STORAGE_KEY]);
    expect(loadStoredMassFxOptions(storage)).toEqual(withStroke(4));

    saved.set(MASS_FX_STORAGE_KEY, "{not json");
    expect(loadStoredMassFxOptions(storage)).toEqual(defaultMassFxOptions());
    expect(loadStoredMassFxOptions(null)).toEqual(defaultMassFxOptions());
  });

  it("is kept apart from the Icon FX style", () => {
    const saved = new Map<string, string>();
    const storage = {
      getItem: (key: string) => saved.get(key) ?? null,
      setItem: (key: string, value: string) => void saved.set(key, value),
    };
    storeMassFxOptions(storage, withStroke(4));
    expect(loadStoredMassFxOptions(storage, ICON_FX_STORAGE_KEY)).toEqual(defaultMassFxOptions());
    storeMassFxOptions(storage, withStroke(9), ICON_FX_STORAGE_KEY);
    expect(loadStoredMassFxOptions(storage)).toEqual(withStroke(4));
    expect(loadStoredMassFxOptions(storage, ICON_FX_STORAGE_KEY)).toEqual(withStroke(9));
  });

  it("reads a style saved before the sprite types with the new defaults and keeps the rest", () => {
    for (const skipGlowFrames of [true, false]) {
      const { spriteTypes: _spriteTypes, ...rest } = withStroke(4);
      const old = JSON.stringify({ ...rest, scaleWithQuality: false, skipGlowFrames });
      const loaded = loadStoredMassFxOptions({ getItem: () => old });
      expect(loaded).toEqual({ ...withStroke(4), scaleWithQuality: false });
      expect(loaded.spriteTypes).toEqual(defaultMassFxOptions().spriteTypes);
      // The old option is not carried along into what is saved next.
      expect(loaded).not.toHaveProperty("skipGlowFrames");
    }
  });

  it("keeps the chosen sprite types between sessions, and repairs damaged ones", () => {
    const saved = new Map<string, string>();
    const storage = {
      getItem: (key: string) => saved.get(key) ?? null,
      setItem: (key: string, value: string) => void saved.set(key, value),
    };
    const spriteTypes = { primary: false, secondary: true, extra: true, glow: true };
    storeMassFxOptions(storage, { ...withStroke(4), spriteTypes });
    expect(loadStoredMassFxOptions(storage).spriteTypes).toEqual(spriteTypes);

    const allOff = { primary: false, secondary: false, extra: false, glow: false };
    storeMassFxOptions(storage, { ...withStroke(4), spriteTypes: allOff });
    expect(loadStoredMassFxOptions(storage).spriteTypes).toEqual(allOff);

    const defaults = defaultMassFxOptions().spriteTypes;
    for (const damaged of [null, "all", [true], 1]) {
      expect(sanitizeMassFxOptions({ spriteTypes: damaged }).spriteTypes).toEqual(defaults);
    }
    expect(
      sanitizeMassFxOptions({ spriteTypes: { primary: "no", secondary: true, capsule: true } })
        .spriteTypes,
    ).toEqual({ ...defaults, secondary: true });
  });

  it("survives a storage that refuses to save", () => {
    const full = {
      setItem: () => {
        throw new Error("quota");
      },
    };
    expect(() => storeMassFxOptions(full, withStroke(4))).not.toThrow();
    expect(() => storeMassFxOptions(null, withStroke(4))).not.toThrow();
  });
});

describe("custom patterns in a style", () => {
  const id = "0123456789abcdef".repeat(2);
  const styleOf = (fill: Record<string, unknown>): unknown => ({
    style: {
      effects: [
        { type: "patternOverlay", fill },
        { type: "stroke", fillType: "pattern", pattern: fill },
        { type: "bevelEmboss", textureEnabled: true, texture: fill },
      ],
    },
  });
  const fillsOf = (raw: unknown): unknown[] =>
    sanitizeMassFxOptions(raw).style.effects.map((effect) => {
      const fill = massFxPatternInUse(effect);
      return fill && [fill.pattern, fill.customId, fill.scale];
    });

  it("are kept by their id, wherever an effect can have one", () => {
    const kept = styleOf({ pattern: "custom", customId: id, scale: 250 });
    expect(fillsOf(kept)).toEqual(Array(3).fill(["custom", id, 250]));
    expect(massFxCustomPatternIds(sanitizeMassFxOptions(kept).style)).toEqual([id]);
  });

  it("become the default pattern when they name none, and the rest of the fill stays", () => {
    for (const customId of ["", "../../secret", id.toUpperCase(), `${id}0`, 7, undefined]) {
      const damaged = styleOf({ pattern: "custom", customId, scale: 250 });
      expect(fillsOf(damaged), String(customId)).toEqual(Array(3).fill(["checker", "", 250]));
    }
    // A pattern this version does not know, and an id that a built-in pattern has no use for.
    expect(fillsOf(styleOf({ pattern: "zebra" }))[0]).toEqual(["checker", "", 100]);
    expect(fillsOf(styleOf({ pattern: "dots", customId: id }))[0]).toEqual(["dots", "", 100]);
  });

  it("count as used only while an effect draws with them", () => {
    const options = sanitizeMassFxOptions(styleOf({ pattern: "custom", customId: id }));
    const [overlay, stroke, bevel] = options.style.effects;
    const unused = [
      { ...overlay, enabled: false },
      { ...stroke, fillType: "color" },
      { ...bevel, textureEnabled: false },
    ] as typeof options.style.effects;
    expect(massFxCustomPatternIds({ ...options.style, effects: unused })).toEqual([]);
    expect(massFxCustomPatternIds({ ...options.style, effects: [unused[0], stroke] })).toEqual([id]);
  });
});

describe("Icon FX options", () => {
  it("end their pixel values at 50 and keep every other value", () => {
    expect(FX_LIMITS.iconFx).toEqual({ sizePx: 50, distancePx: 50, patternOffsetPx: 50 });
    const options = defaultMassFxOptions();
    const texture = { ...MASS_FX_EFFECT_DEFAULTS.bevelEmboss.texture, scale: 700, offsetX: -300 };
    const percent = { ...MASS_FX_EFFECT_DEFAULTS.gradientOverlay.fill, offsetX: 90, scale: 140 };
    options.style.effects = [
      { ...defaultMassFxEffect("dropShadow"), size: 250, distance: 2000, opacity: 90, angle: 170 },
      { ...defaultMassFxEffect("satin"), size: 51, distance: 50 },
      { ...defaultMassFxEffect("outerGlow"), size: 49, range: 95 },
      { ...defaultMassFxEffect("bevelEmboss"), size: 80, depth: 900, soften: 16, texture },
      { ...defaultMassFxEffect("gradientOverlay"), fill: percent },
    ];
    const before = structuredClone(options);
    const fitted = fitIconFxOptions(options);
    expect(fitted).toEqual({
      ...before,
      scaleWithQuality: false,
      style: {
        ...before.style,
        effects: [
          { ...before.style.effects[0], size: 50, distance: 50 },
          { ...before.style.effects[1], size: 50 },
          before.style.effects[2],
          { ...before.style.effects[3], size: 50, texture: { ...texture, offsetX: -50 } },
          before.style.effects[4],
        ],
      },
    });
    expect(options).toEqual(before);
    expect(fitIconFxOptions(fitted)).toEqual(fitted);
  });

  it("start with the defaults of Mass FX, all of which are within the limits", () => {
    expect(defaultIconFxOptions()).toEqual({ ...defaultMassFxOptions(), scaleWithQuality: false });
    const all = { ...defaultMassFxOptions(), style: styleWith(...MASS_FX_EFFECT_ORDER) };
    expect(fitIconFxOptions(all).style).toEqual(all.style);
  });
});

describe("options with a saved style", () => {
  const wide: MassFxStyle = {
    ...styleWith("stroke"),
    globalLight: { angle: 120, altitude: 45 },
    effects: [{ ...defaultMassFxEffect("stroke"), size: 200 }],
  };

  it("take the whole style and keep what is not part of one", () => {
    const options: MassFxOptions = {
      style: styleWith("satin", "dropShadow"),
      scaleWithQuality: true,
      pixelArt: "on",
      spriteTypes: { primary: false, secondary: true, extra: false, glow: true },
    };
    const before = JSON.stringify([options, wide]);
    const next = massFxOptionsWithStyle(options, wide, "massFx");
    expect(next).toEqual({ ...options, style: wide });
    expect(massFxOptionsWithStyle(options, wide, "iconFx")).toEqual({
      ...options,
      scaleWithQuality: false,
      style: { ...wide, effects: [{ ...wide.effects[0], size: 50 }] },
    });
    // Neither is changed, and the options share nothing with the saved style.
    expect(JSON.stringify([options, wide])).toBe(before);
    expect(next.style.effects[0]).not.toBe(wide.effects[0]);
  });

  it("tell which styles a tool takes as they are", () => {
    expect(massFxStyleFits(wide, "massFx")).toBe(true);
    expect(massFxStyleFits(wide, "iconFx")).toBe(false);
    expect(massFxStyleFits(styleWith(...MASS_FX_EFFECT_ORDER), "iconFx")).toBe(true);
  });
});

describe("the defaults of a curve's points and a gradient's stops", () => {
  it("are the ones of a gradient that was not changed", () => {
    for (const { gradient } of [
      MASS_FX_EFFECT_DEFAULTS.gradientOverlay.fill,
      MASS_FX_EFFECT_DEFAULTS.stroke.gradient,
      MASS_FX_EFFECT_DEFAULTS.outerGlow,
      MASS_FX_EFFECT_DEFAULTS.innerGlow,
    ]) {
      gradient.opacityStops.forEach((stop, index) => {
        expect(defaultMassFxGradientStop(gradient.opacityStops.length, index, gradient)).toEqual(stop);
      });
      gradient.colorStops.forEach(({ location, midpoint }, index) => {
        const count = gradient.colorStops.length;
        expect(defaultMassFxGradientStop(count, index, gradient)).toMatchObject({ location, midpoint });
      });
    }
  });

  it("spread evenly when there are more of them", () => {
    const { gradient } = MASS_FX_EFFECT_DEFAULTS.outerGlow;
    const stops = [0, 1, 2, 3, 4].map((index) => defaultMassFxGradientStop(5, index, gradient));
    expect(stops.map(({ location }) => location)).toEqual([0, 25, 50, 75, 100]);
    // Between the ends a stop is opaque, as one that was just added is.
    expect(stops.slice(1, 4).map(({ opacity }) => opacity)).toEqual([100, 100, 100]);

    const points = [0, 90, 255].map((x) => ({ x, y: 7, corner: false }));
    expect(points.map((_, index) => defaultMassFxContourPoint(points, index))).toEqual([
      { x: 0, y: 0 },
      { x: 128, y: 90 },
      { x: 255, y: 255 },
    ]);
  });
});

describe("Mass FX undo and redo", () => {
  const strokeSize = (history: MassFxHistory): number | null => {
    const effect = history.present.style.effects[0];
    return effect && effect.type === "stroke" ? effect.size : null;
  };

  it("undoes and redoes a change", () => {
    let history = initialMassFxHistory();
    history = massFxHistoryReducer(history, { type: "set", options: withStroke(3) });
    history = massFxHistoryReducer(history, { type: "set", options: withStroke(8) });
    expect(strokeSize(history)).toBe(8);
    history = massFxHistoryReducer(history, { type: "undo" });
    expect(strokeSize(history)).toBe(3);
    history = massFxHistoryReducer(history, { type: "undo" });
    expect(history.present).toEqual(defaultMassFxOptions());
    expect(massFxHistoryReducer(history, { type: "undo" })).toBe(history);
    history = massFxHistoryReducer(history, { type: "redo" });
    history = massFxHistoryReducer(history, { type: "redo" });
    expect(strokeSize(history)).toBe(8);
    expect(massFxHistoryReducer(history, { type: "redo" })).toBe(history);
  });

  it("makes one step of a slider that is dragged, and a new step once it is let go", () => {
    let history = initialMassFxHistory(withStroke(3));
    for (const size of [4, 5, 6]) {
      history = massFxHistoryReducer(history, {
        type: "set",
        options: withStroke(size),
        key: "effect:0:size",
      });
    }
    expect(history.past).toHaveLength(1);
    history = massFxHistoryReducer(history, { type: "settle" });
    history = massFxHistoryReducer(history, {
      type: "set",
      options: withStroke(9),
      key: "effect:0:size",
    });
    expect(history.past).toHaveLength(2);
    history = massFxHistoryReducer(history, { type: "undo" });
    expect(strokeSize(history)).toBe(6);
    history = massFxHistoryReducer(history, { type: "undo" });
    expect(strokeSize(history)).toBe(3);
  });

  it("drops the redo steps when something new is changed", () => {
    let history = initialMassFxHistory();
    history = massFxHistoryReducer(history, { type: "set", options: withStroke(3) });
    history = massFxHistoryReducer(history, { type: "undo" });
    expect(history.future).toHaveLength(1);
    history = massFxHistoryReducer(history, { type: "set", options: withStroke(5) });
    expect(history.future).toEqual([]);
  });

  it("ignores a change that changes nothing", () => {
    const history = initialMassFxHistory(withStroke(3));
    expect(massFxHistoryReducer(history, { type: "set", options: withStroke(3) })).toBe(history);
    expect(massFxHistoryReducer(history, { type: "settle" })).toBe(history);
  });

  it("can undo a reset", () => {
    let history = initialMassFxHistory(withStroke(3));
    history = massFxHistoryReducer(history, { type: "reset" });
    expect(history.present).toEqual(defaultMassFxOptions());
    history = massFxHistoryReducer(history, { type: "undo" });
    expect(strokeSize(history)).toBe(3);
  });

  it("keeps the last hundred steps", () => {
    let history = initialMassFxHistory();
    for (let size = 1; size <= MASS_FX_HISTORY_LIMIT + 20; size += 1) {
      history = massFxHistoryReducer(history, { type: "set", options: withStroke(size) });
    }
    expect(history.past).toHaveLength(MASS_FX_HISTORY_LIMIT);
  });
});

describe("Mass FX colours", () => {
  it("writes and reads hex colours", () => {
    expect(massFxRgbToHex([255, 0, 128])).toBe("#ff0080");
    expect(massFxRgbToHex([300, -4, 15.6])).toBe("#ff0010");
    expect(massFxHexToRgb("#FF0080")).toEqual([255, 0, 128]);
    expect(massFxHexToRgb("0a0b0c")).toEqual([10, 11, 12]);
    expect(massFxHexToRgb("#fff")).toBeNull();
    expect(massFxHexToRgb("red")).toBeNull();
  });

  it("shows a gradient's stops in order", () => {
    const gradient = defaultMassFxEffect("gradientOverlay").fill.gradient;
    expect(massFxGradientCss(gradient)).toBe("linear-gradient(90deg, #000000 0%, #ffffff 100%)");
    expect(
      massFxGradientCss({
        ...gradient,
        colorStops: [
          { location: 80, midpoint: 50, color: [0, 0, 255] },
          { location: 10, midpoint: 50, color: [255, 0, 0] },
        ],
      }),
    ).toBe("linear-gradient(90deg, #ff0000 10%, #0000ff 80%)");
    expect(massFxGradientCss({ ...gradient, colorStops: [] })).toBe("transparent");
  });
});
