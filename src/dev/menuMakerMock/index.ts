/**
 * A stand-in for Menu Maker's engine in a plain browser: every command of
 * `src-tauri/src/menu_maker_commands.rs` answered in memory, for screenshots and for trying the
 * screen without the desktop app.
 *
 * Development only, and only behind `?menuMakerMock` (see `services/menuMakerDevMock.ts`). The
 * catalog, the preset and the symbol sets are the app's real data. Everything that is a picture
 * is drawn in code (`draw.ts`): the sample templates, the "original" buttons of a made-up
 * source and the previews. No art of the game is in here.
 */
import {
  MASS_FX_STYLE_DEFAULTS,
  defaultMassFxEffect,
  maxMassFxInstances,
  type MassFxEffect,
  type MassFxStyle,
} from "../../domain/massFx";
import {
  MENU_MAKER_QUALITIES,
  menuFxSlot,
  type MenuFxSavedStyle,
  type MenuFxStack,
  type MenuMakerAssetCredit,
  type MenuMakerAssetRecord,
  type MenuMakerAssetUpdate,
  type MenuMakerButtonInfo,
  type MenuMakerButtonPreview,
  type MenuMakerCreditsPreview,
  type MenuMakerFonts,
  type MenuMakerGenerateProgress,
  type MenuMakerGenerateReport,
  type MenuMakerGenerateRequest,
  type MenuMakerGeodeSheet,
  type MenuMakerImportRequest,
  type MenuMakerLayerSettings,
  type MenuMakerNote,
  type MenuMakerOriginalSprite,
  type MenuMakerOriginalsRequest,
  type MenuMakerPreviewRequest,
  type MenuMakerProject,
  type MenuMakerProjectSummary,
  type MenuMakerQuality,
  type MenuMakerResolvedButton,
  type MenuMakerShape,
  type MenuMakerSource,
  type MenuMakerSourceInfo,
  type MenuMakerStoreKind,
  type MenuMakerTemplateManifest,
} from "../../domain/menuMaker";
import type { MenuMakerDevMock } from "../../services/menuMakerDevMock";
import {
  GEODE_KINDS,
  catalog,
  presetData,
  presetSymbolOf,
  spriteByName,
  symbolById,
  symbolLicense,
  symbolManifest,
  symbolSvg,
} from "./data";
import {
  SCHEMES,
  drawButton,
  fxOf,
  templateColorOf,
  pictureSvg,
  svgUrl,
  symbolMarkup,
  templateMarkup,
  userSymbolMarkup,
  type LabelStyle,
} from "./draw";
import { catalogButton, geodeButton, resolveButton } from "./resolver";

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const wait = (ms: number): Promise<void> => new Promise((done) => window.setTimeout(done, ms));
const QUALITY_FACTOR: Record<MenuMakerQuality, number> = { sd: 0.25, hd: 0.5, uhd: 1 };
const HOME = "/home/you";

// ---- The sample library ----------------------------------------------------------------------

type Design = "spark" | "heart" | "logo";
type MockAsset = { record: MenuMakerAssetRecord; scheme: string; design?: Design };

const OWN_WORK: MenuMakerAssetCredit = { origin: "ownWork", author: "", license: "", source: "", note: "" };

const TEMPLATE_SIZES: Record<string, [number, number]> = {
  circle: [256, 256],
  roundedSquare: [256, 256],
  card: [420, 420],
  cross: [440, 440],
  long: [512, 160],
  tab: [368, 128],
};

function manifestFor(shape: MenuMakerShape): MenuMakerTemplateManifest {
  return { shape, fit: shape === "long" ? "nineSlice" : "contain", face: { x: 0, y: 0, w: 1, h: 1 },
    ...(shape === "long" ? { nineSlice: { left: 0.16, top: 0.3, right: 0.16, bottom: 0.3 } } : {}) };
}

function templateAsset(
  id: string,
  name: string,
  shape: MenuMakerShape,
  scheme: string,
  credit: MenuMakerAssetCredit = OWN_WORK,
): MockAsset {
  const [width, height] = TEMPLATE_SIZES[shape] ?? [256, 256];
  return {
    scheme,
    record: {
      schema: 1,
      id,
      kind: "template",
      format: "svg",
      name,
      width,
      height,
      sha256: id.padEnd(64, "0"),
      credit,
      addedAt: "2026-12-30T18:00:00Z",
      template: manifestFor(shape),
    },
  };
}

function pictureAsset(id: string, name: string, kind: "symbol" | "art", design: Design, format: "png" | "svg", credit = OWN_WORK): MockAsset {
  return {
    scheme: "aqua",
    design,
    record: { schema: 1, id, kind, format, name, width: 256, height: 256, sha256: id.padEnd(64, "0"), credit, addedAt: "2026-12-30T18:05:00Z" },
  };
}

function seedLibrary(): MockAsset[] {
  const tabOn = templateAsset("tpl-aqua-tab", "Aqua tab", "tab", "aqua");
  tabOn.record.template = { ...manifestFor("tab"), variants: { off: "tpl-slate-tab" } };
  return [
    templateAsset("tpl-aqua-circle", "Aqua circle", "circle", "aqua"),
    templateAsset("tpl-aqua-square", "Aqua square", "roundedSquare", "aqua"),
    templateAsset("tpl-aqua-pill", "Aqua pill", "long", "aqua"),
    tabOn,
    templateAsset("tpl-slate-tab", "Slate tab", "tab", "slate"),
    templateAsset("tpl-aqua-card", "Aqua card", "card", "aqua"),
    templateAsset("tpl-aqua-cross", "Aqua diamond", "cross", "aqua"),
    templateAsset("tpl-ember-circle", "Ember circle", "circle", "ember", {
      origin: "freeLicense",
      author: "Nia Vale",
      license: "CC BY 4.0",
      source: "https://example.org/nia-vale/ember-buttons",
      note: "",
    }),
    templateAsset("tpl-violet-square", "Violet square", "roundedSquare", "violet", {
      origin: "permission",
      author: "Kestrel",
      license: "",
      source: "",
      note: "Asked on Discord: free to use in packs with credit",
    }),
    templateAsset("tpl-found-circle", "Found circle", "circle", "slate", {
      origin: "unknown",
      author: "",
      license: "",
      source: "",
      note: "",
    }),
    pictureAsset("sym-spark", "My spark", "symbol", "spark", "svg"),
    pictureAsset("sym-heart", "Pixel heart", "symbol", "heart", "png", {
      origin: "permission",
      author: "Kestrel",
      license: "",
      source: "",
      note: "Made for this pack",
    }),
    pictureAsset("art-logo", "My logo", "art", "logo", "png"),
  ];
}

// ---- Sample styles, fonts and a sample project ---------------------------------------------

function effect<K extends MassFxEffect["type"]>(kind: K, changes: Partial<Extract<MassFxEffect, { type: K }>>): MassFxEffect {
  return { ...defaultMassFxEffect(kind), ...changes } as MassFxEffect;
}

const INK_STROKE = effect("stroke", { size: 6, color: [6, 30, 48], opacity: 100 });
const SOFT_SHADOW = effect("dropShadow", { distance: 8, size: 12, opacity: 45, useGlobalLight: false, angle: 90 });
const GOLD_STROKE = effect("stroke", { size: 8, color: [255, 209, 102], opacity: 100 });
const RED_GLOW = effect("outerGlow", { size: 18, color: [255, 93, 115], opacity: 85 });
const BEVEL = effect("bevelEmboss", { size: 10, depth: 160 });

function styleOf(effects: MassFxEffect[]): MassFxStyle {
  return { ...clone(MASS_FX_STYLE_DEFAULTS), effects: clone(effects) };
}

function seedStyles(): MenuFxSavedStyle[] {
  const saved = (id: string, name: string, effects: MassFxEffect[]): MenuFxSavedStyle => ({
    format: "tm2-menu-fx-style",
    schema: 1,
    id,
    name,
    style: styleOf(effects),
    createdAt: "2026-12-29T20:10:00Z",
    updatedAt: "2026-12-29T20:10:00Z",
  });
  return [
    saved("style-ink", "Ink outline", [INK_STROKE, SOFT_SHADOW]),
    saved("style-neon", "Neon glow", [effect("stroke", { size: 4, color: [255, 255, 255] }), effect("outerGlow", { size: 22, color: [62, 239, 208], opacity: 90 })]),
    saved("style-gold", "Gold bevel", [BEVEL, GOLD_STROKE, effect("colorOverlay", { color: [255, 209, 102], opacity: 35 })]),
  ];
}

const FONTS: MenuMakerFonts = {
  defaultFamily: "DejaVu Sans",
  families: [
    ["Arial", 4],
    ["Comic Neue", 4],
    ["Courier New", 4],
    ["DejaVu Sans", 6],
    ["DejaVu Sans Mono", 4],
    ["DejaVu Serif", 4],
    ["Georgia", 4],
    ["Impact", 1],
    ["Liberation Sans", 4],
    ["Liberation Serif", 4],
    ["Noto Sans", 8],
    ["Noto Serif", 8],
    ["Open Sans", 10],
    ["Roboto", 12],
    ["Times New Roman", 4],
    ["Trebuchet MS", 4],
    ["Ubuntu", 8],
    ["Verdana", 4],
  ].map(([name, count]) => ({
    name: String(name),
    monospaced: /Mono|Courier/.test(String(name)),
    styles: Array.from({ length: Number(count) }, (_, index) => ({
      weight: [400, 700, 300, 500, 600, 800][Math.floor(index / 2) % 6],
      italic: index % 2 === 1,
    })),
  })),
};

const NOW = "2026-12-31T17:40:00Z";

function emptyProject(id: string, name: string): MenuMakerProject {
  return {
    schema: 1,
    id,
    name,
    catalogVersion: catalog.catalogVersion,
    presetVersion: presetData.presetVersion,
    createdAt: NOW,
    updatedAt: NOW,
    source: { kind: "gameInstall" },
    geode: { enabled: false },
    global: {},
    families: {},
    kinds: {},
    groups: [],
    buttons: {},
  };
}

/** The layers of the sample project: one of everything the screen can show. */
function sampleLayers(): Pick<MenuMakerProject, "global" | "families" | "kinds" | "groups" | "buttons"> {
  const global: MenuMakerLayerSettings = {
    template: {
      shapes: {
        circle: "tpl-aqua-circle",
        roundedSquare: "tpl-aqua-square",
        long: "tpl-aqua-pill",
        tab: "tpl-aqua-tab",
        card: "tpl-aqua-card",
        cross: "tpl-aqua-cross",
      },
    },
    tint: "#ffffff",
    label: { color: "#ffffff", stroke: { color: "#06344c", width: 0.09 } },
    menuFx: {
      template: { effects: { dropShadow: clone(SOFT_SHADOW) } },
      symbol: { effects: { stroke: clone(INK_STROKE) } },
    },
    states: { off: { tint: "#9fb3c8" }, disabled: { tint: "#7d8797" } },
  };
  return {
    global,
    families: {
      main: { label: { font: "Pusab", weight: 800 } },
    },
    kinds: {
      "nav.back": { tint: "#ffe066", symbol: { scale: 1.1 } },
      "square.tool": { template: { shapes: { roundedSquare: "tpl-violet-square" } } },
      "round.toggle": { symbol: { set: "lucide" } },
    },
    groups: [
      {
        id: "group-1",
        name: "Danger buttons",
        members: [
          "GJ_closeBtn_001.png",
          "GJ_deleteBtn_001.png",
          "GJ_trashBtn_001.png",
          "GJ_deleteSongBtn_001.png",
          "GJ_resetBtn_001.png",
          "threadBtn_delete_001.png",
        ],
        set: {
          template: { shapes: { circle: "tpl-ember-circle" } },
          tint: "#fff3d0",
          menuFx: { symbol: { effects: { outerGlow: clone(RED_GLOW), stroke: { none: true } } } },
        },
      },
    ],
    buttons: {
      "GJ_playBtn_001.png": {
        symbol: { ref: "lucide:play", scale: 1.15 },
        tint: "#ffe066",
        menuFx: {
          template: { effects: { stroke: clone(GOLD_STROKE), bevelEmboss: clone(BEVEL) } },
          symbol: { effects: { dropShadow: clone(SOFT_SHADOW) } },
        },
      },
      "GJ_garageBtn_001.png": { symbol: { ref: "user:sym-spark" }, tint: { none: true } },
      "GJ_infoBtn_001.png": { template: { shapes: { circle: "tpl-found-circle" } } },
      "gj_ytIcon_001.png": { mode: "compose" },
      "GJ_optionsBtn_001.png": { symbol: { ref: "game-icons:lorc/cog" } },
      // A set that has no symbol for "map packs": the preset's own set steps in, with a note.
      "GJ_mapPacksBtn_001.png": { symbol: { set: "game-icons" } },
    },
  };
}

// ---- The engine ------------------------------------------------------------------------------

export function createMenuMakerMock(): MenuMakerDevMock {
  const library = seedLibrary();
  const styles = seedStyles();
  const stores: Record<MenuMakerStoreKind, Map<string, MenuMakerProject>> = {
    project: new Map(),
    preset: new Map(),
  };
  let nextNumber = 1;
  let running = false;
  let cancelled = false;

  const sample = { ...emptyProject("sample-aqua", "Aqua Menu"), ...sampleLayers() };
  stores.project.set(sample.id, sample);
  stores.project.set("sample-blank", { ...emptyProject("sample-blank", "Untitled test"), updatedAt: "2026-12-28T09:12:00Z" });
  stores.preset.set("preset-aqua", { ...emptyProject("preset-aqua", "Aqua with ink outlines"), ...sampleLayers(), updatedAt: "2026-12-30T21:00:00Z" });

  const asset = (id: string | null | undefined): MockAsset | undefined =>
    id ? library.find((entry) => entry.record.id === id) : undefined;

  const summary = (project: MenuMakerProject): MenuMakerProjectSummary => ({
    id: project.id,
    name: project.name,
    updatedAt: project.updatedAt,
    schema: project.schema,
    problem: null,
  });

  const buttonInfo = (name: string): MenuMakerButtonInfo | null => {
    const sprite = spriteByName.get(name);
    if (sprite) {
      return catalogButton(sprite);
    }
    return name.includes("/") ? geodeButton(name) : null;
  };

  const resolveAll = (project: MenuMakerProject, sprites: string[] | null): MenuMakerResolvedButton[] => {
    if (sprites === null) {
      return catalog.sprites.map((sprite) => resolveButton(project, catalogButton(sprite)));
    }
    return sprites.flatMap((name) => {
      const info = buttonInfo(name);
      return info ? [resolveButton(project, info)] : [];
    });
  };

  // ---- Sizes and sheets ----------------------------------------------------------------------

  const geodeFrames: { name: string; size: [number, number] }[] = [
    ...["Green", "Blue", "Pink", "Gray", "DarkPurple", "DarkAqua"].map((color) => ({
      name: `geode.loader/baseCircle_Medium_${color}.png`,
      size: [196, 196] as [number, number],
    })),
    ...["Green", "Blue"].map((color) => ({ name: `geode.loader/baseCircle_Big_${color}.png`, size: [260, 260] as [number, number] })),
    { name: "geode.loader/baseTab_Normal_Selected.png", size: [368, 128] },
    { name: "geode.loader/baseTab_Normal_Unselected.png", size: [368, 128] },
    ...["Green", "Aqua", "Orange", "Gray"].map((color) => ({ name: `geode.loader/baseEditor_Normal_${color}.png`, size: [160, 160] as [number, number] })),
    ...["Blue", "Gray", "Purple"].map((color) => ({ name: `geode.loader/baseAccount_Normal_${color}.png`, size: [192, 192] as [number, number] })),
    { name: "geode.loader/baseIconSelect_Normal_Selected.png", size: [160, 160] },
    { name: "geode.loader/baseIconSelect_Normal_Unselected.png", size: [160, 160] },
    { name: "geode.loader/baseLeaderboard_Normal_Blue.png", size: [160, 160] },
    { name: "geode.loader/baseCross_Small_Green.png", size: [240, 240] },
    { name: "geode.loader/baseCategory_Big_Green.png", size: [418, 418] },
    { name: "geode.loader/logo.png", size: [300, 300] },
    { name: "demo.tweaks/settings-gear.png", size: [140, 140] },
    { name: "demo.tweaks/pin.png", size: [96, 96] },
    { name: "demo.tweaks/badge-new.png", size: [180, 80] },
  ];
  const geodeSize = new Map(geodeFrames.map((frame) => [frame.name, frame.size]));

  const sizeOf = (name: string, quality: MenuMakerQuality, canvases?: Record<string, [number, number]>): [number, number] => {
    const sprite = spriteByName.get(name);
    if (sprite) {
      return sprite.sizes[quality];
    }
    const full = geodeSize.get(name) ?? [160, 160];
    return canvases?.[name] ?? [Math.round(full[0] * QUALITY_FACTOR[quality]), Math.round(full[1] * QUALITY_FACTOR[quality])];
  };

  const qualitiesOf = (source: MenuMakerSource): MenuMakerQuality[] => {
    if (source.kind === "folder") {
      // A pack made for medium and high only, and a folder that is no pack at all.
      return /empty/i.test(source.path) ? [] : ["hd", "uhd"];
    }
    return /empty/i.test(source.resourcesDir ?? "") ? [] : [...MENU_MAKER_QUALITIES];
  };
  const stemOf = (base: string, quality: MenuMakerQuality): string =>
    quality === "sd" ? base : `${base}-${quality}`;
  const sheetBases = [...new Set(catalog.sprites.map((sprite) => sprite.sheet))];

  const describeSource = (source: MenuMakerSource): MenuMakerSourceInfo => {
    const qualities = qualitiesOf(source);
    return {
      dir:
        source.kind === "folder"
          ? source.path
          : (source.resourcesDir ?? `${HOME}/.steam/steam/steamapps/common/Geometry Dash/Resources`),
      qualities,
      sheets: qualities.flatMap((quality) =>
        sheetBases.map((base) => ({
          base,
          quality,
          stem: stemOf(base, quality),
          catalogSprites: catalog.sprites.filter((sprite) => sprite.sheet === base).length,
        })),
      ),
    };
  };

  const discoverGeode = (): MenuMakerGeodeSheet[] =>
    MENU_MAKER_QUALITIES.flatMap((quality) => {
      const sheet = (modId: string, base: string, prefix: string): MenuMakerGeodeSheet => ({
        modId,
        base,
        quality,
        stem: stemOf(base, quality),
        frames: geodeFrames
          .filter((frame) => frame.name.startsWith(prefix))
          .map((frame) => ({ button: geodeButton(frame.name), size: sizeOf(frame.name, quality) })),
      });
      return [sheet("geode.loader", "BlankSheet", "geode.loader/base"), sheet("geode.loader", "APISheet", "geode.loader/logo"), sheet("demo.tweaks", "ModSheet", "demo.tweaks/")];
    });

  // ---- Pictures ------------------------------------------------------------------------------

  const assetMarkup = (entry: MockAsset, w: number, h: number, state: MenuMakerButtonInfo["state"] = "normal"): string => {
    if (entry.record.kind === "template" && entry.record.template) {
      const variant = asset(entry.record.template.variants?.[state]);
      const shown = variant ?? entry;
      return templateMarkup(entry.record.template.shape, SCHEMES[shown.scheme] ?? SCHEMES.aqua, w, h);
    }
    const side = Math.min(w, h);
    return userSymbolMarkup(entry.design ?? "spark", (w - side) / 2, (h - side) / 2, side, null);
  };

  const assetPicture = (id: string, maxSide: number): string => {
    const entry = asset(id);
    if (!entry) {
      throw new Error("a picture of the library was changed outside the app; add it again");
    }
    const { width, height } = entry.record;
    const scale = Math.min(1, maxSide / Math.max(width, height));
    const w = Math.max(1, Math.round(width * scale));
    const h = Math.max(1, Math.round(height * scale));
    return svgUrl(pictureSvg(assetMarkup(entry, w, h), w, h));
  };

  const symbolColor = "#ffffff";

  /** A button as the made-up source has it: the classic look, with the button's preset symbol. */
  const drawOriginal = async (info: MenuMakerButtonInfo, w: number, h: number, quality: MenuMakerQuality): Promise<string> => {
    const sprite = spriteByName.get(info.name);
    const preset = sprite ? presetSymbolOf(sprite, null) : null;
    const svg = preset ? await symbolSvg(preset.symbol) : null;
    const set = symbolManifest.sets.find((entry) => entry.id === preset?.set);
    const scheme = info.state === "off" || info.state === "disabled" ? SCHEMES.muted : SCHEMES.classic;
    const hasShape = info.shape !== "none" && info.shape !== "art";
    const label: LabelStyle | null =
      info.label !== null
        ? { text: info.label, font: null, weight: 800, italic: false, color: "#ffffff", scale: 1, stroke: { color: scheme.rim, width: 0.1 }, shadow: null }
        : null;
    const showsSymbol = svg !== null && !info.noSymbol && (info.contents === "symbol" || info.contents === "symbolText" || !hasShape);
    const drawing = drawButton({
      width: w,
      height: h,
      shape: info.shape,
      slots: catalog.shapes[info.shape],
      quality,
      template: hasShape ? (tw, th) => templateMarkup(info.shape, info.brand ? SCHEMES.slate : scheme, tw, th) : null,
      templateScale: 1,
      templateColor: null,
      symbol: showsSymbol ? (x, y, side) => symbolMarkup(svg, set?.background ?? "none", x, y, side, hasShape ? symbolColor : "#dfe8f7") : null,
      symbolScale: 1,
      symbolPadding: hasShape ? 0.06 : 0,
      symbolOffset: [0, 0],
      symbolRotation: 0,
      symbolFlip: "none",
      label,
      fxTemplate: { blending: null, globalLight: null, effects: [] },
      fxSymbol: { blending: null, globalLight: null, effects: hasShape ? [effect("stroke", { size: 5, color: [20, 61, 9] })] : [] },
    });
    return drawing.svg;
  };

  const noteOf = (code: MenuMakerNote["code"], level: MenuMakerNote["level"], sprite: string, subject: string | null): MenuMakerNote => ({
    code,
    level,
    sprite,
    message: "",
    subject,
  });

  /**
   * The ids of the pictures a template has for a button at `qualities`, each once. A picture for the
   * state of the button is used at every quality, before one for the quality.
   */
  const templatePicturesOf = (
    resolved: MenuMakerResolvedButton,
    qualities: readonly MenuMakerQuality[],
  ): string[] => {
    const mode = resolved.mode.value;
    const template =
      mode === "compose" || mode === "baseOnly" ? asset(resolved.template.value)?.record.template : undefined;
    const ofState = template?.variants?.[resolved.templateVariant.value ?? resolved.button.state];
    const ids = qualities.map((quality) => ofState ?? template?.qualities?.[quality]);
    return [...new Set(ids.filter((id) => id !== undefined))];
  };

  /** The notes the engine would give for a button that is generated. */
  const notesOf = (resolved: MenuMakerResolvedButton, qualities: readonly MenuMakerQuality[]): MenuMakerNote[] => {
    const notes: MenuMakerNote[] = [];
    const name = resolved.button.name;
    const mode = resolved.mode.value;
    const used: (string | null)[] = [
      mode === "customArt" ? resolved.art.value : mode === "symbolOnly" ? null : resolved.template.value,
      resolved.symbolPick.kind === "user" ? resolved.symbolPick.asset : null,
    ];
    for (const id of used) {
      if (!id) {
        continue;
      }
      const entry = asset(id);
      if (!entry) {
        notes.push(noteOf("missingAsset", "warning", name, id));
      } else if (entry.record.credit.origin === "unknown") {
        notes.push(noteOf("unknownSource", "warning", name, id));
      }
    }
    const template = mode === "customArt" || mode === "symbolOnly" ? undefined : asset(resolved.template.value);
    const pictures = templatePicturesOf(resolved, qualities);
    if (template && pictures.some((id) => !asset(id))) {
      notes.push(noteOf("templatePictureMissing", "warning", name, template.record.id));
    }
    for (const id of pictures) {
      if (asset(id)?.record.credit.origin === "unknown") {
        notes.push(noteOf("unknownSource", "warning", name, id));
      }
    }
    if (template?.record.template && template.record.template.shape !== resolved.button.shape) {
      notes.push(noteOf("shapeMismatch", "info", name, template.record.id));
    }
    if (resolved.button.brand || (resolved.symbolPick.kind === "bundled" && resolved.symbolPick.trademark)) {
      notes.push(noteOf("trademark", "warning", name, null));
    }
    if (resolved.symbolPick.kind === "missing") {
      notes.push(noteOf("missingSymbol", "warning", name, resolved.symbolPick.id));
    }
    if (resolved.symbolPick.kind === "bundled" && resolved.symbolPick.setFallback) {
      notes.push(noteOf("symbolSetFallback", "info", name, resolved.symbolPick.id));
    }
    const font = resolved.labelFont.value;
    if ((resolved.labelText.value ?? "").trim() !== "" && font && !FONTS.families.some((family) => family.name === font)) {
      notes.push(noteOf("fontNotInstalled", "warning", name, font));
    }
    return notes;
  };

  const preview = async (
    project: MenuMakerProject,
    request: MenuMakerPreviewRequest,
  ): Promise<MenuMakerButtonPreview[]> => {
    if (request.sprites.length > 96) {
      throw new Error("a preview draws at most 96 buttons at once");
    }
    const out: MenuMakerButtonPreview[] = [];
    for (const name of request.sprites) {
      const info = buttonInfo(name);
      if (!info) {
        continue;
      }
      const resolved = resolveButton(project, info);
      const [w, h] = sizeOf(name, request.quality, request.canvases);
      const kept: MenuMakerButtonPreview = {
        sprite: name,
        outcome: resolved.outcome,
        png: null,
        width: w,
        height: h,
        canvas: [w, h],
        padding: [0, 0, 0, 0],
        used: null,
        notes: [],
      };
      if (resolved.outcome.kind !== "generate") {
        out.push(kept);
        continue;
      }
      const mode = resolved.mode.value ?? "keepOriginal";
      const notes = notesOf(resolved, [request.quality]);
      const template = mode === "compose" || mode === "baseOnly" ? asset(resolved.template.value) : undefined;
      const art = mode === "customArt" ? asset(resolved.art.value) : undefined;
      const variant = resolved.templateVariant.value ?? info.state;
      const base = art ?? template;

      const pick = resolved.symbolPick;
      let symbol: ((x: number, y: number, side: number) => string) | null = null;
      if (mode === "compose" || mode === "symbolOnly") {
        if (pick.kind === "bundled") {
          const svg = await symbolSvg(pick.id);
          const set = symbolManifest.sets.find((entry) => entry.id === pick.set);
          const tint = resolved.tint.value ?? "#ffffff";
          if (svg) {
            symbol = (x, y, side) => symbolMarkup(svg, set?.background ?? "none", x, y, side, tint);
          }
        } else if (pick.kind === "user") {
          const entry = asset(pick.asset);
          if (entry) {
            // A picture of the user's keeps its own colors unless a layer tints it.
            const tint = resolved.tint.source.layer === "builtIn" ? null : resolved.tint.value;
            symbol = (x, y, side) => userSymbolMarkup(entry.design ?? "spark", x, y, side, tint);
          }
        }
      }
      const text = mode === "compose" || mode === "symbolOnly" ? (resolved.labelText.value ?? "") : "";
      const font = resolved.labelFont.value;
      const templateColor = templateColorOf({
        tint: resolved.templateTint.value,
        hue: resolved.templateHue.value ?? 0,
        saturation: resolved.templateSaturation.value ?? 0,
        brightness: resolved.templateBrightness.value ?? 0,
      });
      const drawing = drawButton({
        width: w,
        height: h,
        shape: info.shape,
        slots: catalog.shapes[info.shape],
        quality: request.quality,
        template: base ? (tw, th) => assetMarkup(base, tw, th, variant) : null,
        templateScale: resolved.templateScale.value ?? 1,
        templateColor,
        symbol,
        symbolScale: resolved.symbolScale.value ?? 1,
        symbolPadding: resolved.symbolPadding.value ?? 0,
        symbolOffset: resolved.symbolOffset.value ?? [0, 0],
        symbolRotation: resolved.symbolRotation.value ?? 0,
        symbolFlip: resolved.symbolFlip.value ?? "none",
        label: text.trim()
          ? {
              text,
              font: font && FONTS.families.some((family) => family.name === font) ? font : FONTS.defaultFamily,
              weight: resolved.labelWeight.value ?? 700,
              italic: resolved.labelItalic.value ?? false,
              color: resolved.labelColor.value ?? "#ffffff",
              scale: resolved.labelScale.value ?? 1,
              stroke: resolved.labelStroke.value,
              shadow: resolved.labelShadow.value,
            }
          : null,
        fxTemplate: fxOf(resolved.menuFxTemplate),
        fxSymbol: fxOf(resolved.menuFxSymbol),
      });
      out.push({
        ...kept,
        png: svgUrl(drawing.svg),
        width: drawing.width,
        height: drawing.height,
        padding: [drawing.reach, drawing.reach, drawing.reach, drawing.reach],
        used: {
          template: template?.record.id ?? null,
          templatePictures: templatePicturesOf(resolved, [request.quality]).filter((id) => asset(id)),
          symbol:
            pick.kind === "bundled"
              ? { kind: "bundled", id: pick.id, fromPreset: pick.fromPreset }
              : pick.kind === "user"
                ? { kind: "user", asset: pick.asset }
                : null,
          art: art?.record.id ?? null,
          font: text.trim() ? (font ?? FONTS.defaultFamily) : null,
          label: text.trim() || null,
          templateRecolored: base !== undefined && templateColor !== null,
          menuFxTemplate: fxOf(resolved.menuFxTemplate).effects.length > 0,
          menuFxSymbol: fxOf(resolved.menuFxSymbol).effects.length > 0,
        },
        notes,
      });
    }
    return out;
  };

  const originals = async (request: MenuMakerOriginalsRequest): Promise<MenuMakerOriginalSprite[]> => {
    if (request.sprites.length > 96) {
      throw new Error("the original art of at most 96 buttons is read at once");
    }
    const out: MenuMakerOriginalSprite[] = [];
    for (const name of request.sprites) {
      const info = buttonInfo(name);
      if (!info) {
        out.push({ sprite: name, png: null, width: 0, height: 0 });
        continue;
      }
      const [w, h] = sizeOf(name, request.quality);
      out.push({ sprite: name, png: svgUrl(await drawOriginal(info, w, h, request.quality)), width: w, height: h });
    }
    return out;
  };

  // ---- Credits and a run ---------------------------------------------------------------------

  const allButtons = (project: MenuMakerProject): MenuMakerResolvedButton[] => [
    ...resolveAll(project, null),
    ...(project.geode.enabled ? resolveAll(project, geodeFrames.map((frame) => frame.name)) : []),
  ];

  const creditsOf = (project: MenuMakerProject): MenuMakerCreditsPreview => {
    const buttons = allButtons(project);
    const made = buttons.filter((entry) => entry.outcome.kind === "generate");
    const qualities = qualitiesOf(project.source);
    const notes = made.flatMap((entry) => notesOf(entry, qualities));
    const bySet = new Map<string, Set<string>>();
    const assets = new Set<string>();
    const fonts = new Set<string>();
    for (const entry of made) {
      const mode = entry.mode.value;
      if (entry.symbolPick.kind === "bundled" && (mode === "compose" || mode === "symbolOnly")) {
        const names = bySet.get(entry.symbolPick.set) ?? new Set<string>();
        names.add(entry.symbolPick.id.slice(entry.symbolPick.id.indexOf(":") + 1));
        bySet.set(entry.symbolPick.set, names);
      }
      if (entry.symbolPick.kind === "user") {
        assets.add(entry.symbolPick.asset);
      }
      if (entry.template.value && (mode === "compose" || mode === "baseOnly")) {
        assets.add(entry.template.value);
        for (const id of templatePicturesOf(entry, qualities)) {
          assets.add(id);
        }
      }
      if ((entry.labelText.value ?? "").trim() && (mode === "compose" || mode === "symbolOnly")) {
        const font = entry.labelFont.value;
        fonts.add(font && FONTS.families.some((family) => family.name === font) ? font : (FONTS.defaultFamily ?? ""));
      }
    }
    const lines: string[] = [
      "CREDITS",
      "=======",
      "",
      "The menu buttons of this pack were made with the Menu Maker of Texture Manager 2 0.6.0.",
      `${made.length} sprites were generated on 2026-12-31 (UTC).`,
      "",
      "Symbols",
      "-------",
      "",
    ];
    for (const set of symbolManifest.sets) {
      const names = bySet.get(set.id);
      if (!names) {
        continue;
      }
      lines.push(
        `${set.name} (${set.style})`,
        `  By ${set.author}. ${set.homepage}`,
        `  Version: ${set.version}`,
        `  Source: ${set.repository}`,
        `  License: ${set.license}`,
        "  The full license text is at the end of this file.",
        "  Changes: the symbols were resized, recolored and given outlines or other effects to fit the buttons of this pack.",
      );
      const sorted = [...names].sort();
      if (set.attributionRequired) {
        lines.push(`  Symbols used (${sorted.length}), each by its author:`);
        for (const name of sorted.slice(0, 12)) {
          const record = symbolById.get(`${set.id}:${name}`);
          lines.push(`    "${name.split("/").pop()}" by ${record?.author ?? set.author}, ${record?.license ?? set.license}`);
        }
        if (sorted.length > 12) {
          lines.push(`    ... and ${sorted.length - 12} more`);
        }
      } else {
        lines.push(`  Symbols used (${sorted.length}): ${sorted.join(", ")}`);
      }
      lines.push("");
    }
    const used = [...assets].flatMap((id) => asset(id) ?? []);
    if (used.length > 0) {
      lines.push("Art added by the pack's author", "------------------------------");
      for (const entry of used.sort((a, b) => a.record.name.localeCompare(b.record.name))) {
        const { credit, name, kind } = entry.record;
        const who =
          credit.origin === "ownWork"
            ? "the pack author's own work"
            : credit.origin === "unknown"
              ? "SOURCE NOT KNOWN. The pack author did not say where this picture comes from."
              : credit.origin === "freeLicense"
                ? `by ${credit.author}, ${credit.license}, ${credit.source}`
                : `by ${credit.author}, used with permission (${credit.note})`;
        lines.push(`"${name}" (${kind}): ${who}`);
      }
      lines.push("");
    }
    if (fonts.size > 0) {
      lines.push(
        "Fonts",
        "-----",
        `Labels are set in: ${[...fonts].sort().join(", ")}.`,
        "A font has a license of its own. The letters are part of the pictures; no font file is in this pack.",
        "",
      );
    }
    const kept = buttons.length - made.length;
    lines.push(
      "Art that was not generated",
      "--------------------------",
      `${kept} sprites in the sheets of this pack were not generated. They are kept as they are in the pack this menu was made from.`,
      "",
    );
    const trademark = notes.some((note) => note.code === "trademark");
    const unknown = notes.some((note) => note.code === "unknownSource");
    if (trademark || unknown) {
      lines.push("Notices", "-------");
      if (trademark) {
        lines.push("Some buttons show or replace a company's logo. Logos and names are trademarks of their owners, who are not connected to this pack and do not endorse it.");
      }
      if (unknown) {
        lines.push("The source of some art in this pack is not known (see above). Whoever shares the pack is responsible for having the right to use it.");
      }
      lines.push("");
    }
    lines.push("License texts", "-------------", "", "(the full text of each license above follows here)");
    return { text: lines.join("\n"), generated: made.length, kept, notes };
  };

  const generate = async (
    request: MenuMakerGenerateRequest,
    onProgress: (progress: MenuMakerGenerateProgress) => void,
  ): Promise<MenuMakerGenerateReport> => {
    if (running) {
      throw new Error("Menu Maker is already generating a pack");
    }
    const project = request.project;
    const available = qualitiesOf(project.source);
    const qualities = request.qualities && request.qualities.length > 0 ? request.qualities : available;
    const buttons = allButtons(project);
    const made = buttons.filter((entry) => entry.outcome.kind === "generate");
    if (qualities.length === 0) {
      throw new Error("The source has none of the game's menu sheets at the chosen quality.");
    }
    if (made.length === 0) {
      throw new Error(
        "Nothing would be generated. Choose a template for at least one button shape, or switch a kind of button on.",
      );
    }
    if (request.outputDir && /full|used/i.test(request.outputDir)) {
      throw new Error("the output folder already has files in it; choose an empty folder or a new one");
    }
    const sheetOf = (entry: MenuMakerResolvedButton): string =>
      spriteByName.get(entry.button.name)?.sheet ??
      (entry.button.name.startsWith("geode.loader/") ? "geode.loader/BlankSheet" : "demo.tweaks/ModSheet");
    const bases = [...new Set(made.map(sheetOf))];
    const jobs = qualities.flatMap((quality) => bases.map((base) => ({ base, quality })));
    running = true;
    cancelled = false;
    const started = performance.now();
    try {
      const sheets: MenuMakerGenerateReport["sheets"] = [];
      for (const [index, job] of jobs.entries()) {
        await wait(260);
        if (cancelled) {
          throw new Error("operation cancelled");
        }
        const inSheet = buttons.filter((entry) => sheetOf(entry) === job.base);
        const generated = inSheet.filter((entry) => entry.outcome.kind === "generate").length;
        sheets.push({ sheet: stemOf(job.base, job.quality), quality: job.quality, generated, kept: inSheet.length - generated });
        onProgress({ sheetsDone: index + 1, sheetsTotal: jobs.length, sheet: stemOf(job.base, job.quality) });
      }
      const slug = project.name.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "menu";
      return {
        outputDir: request.outputDir ?? `${HOME}/.local/share/texture-manager/menu-maker/output/${slug}`,
        sheets,
        generated: made.length,
        kept: buttons.length - made.length,
        notes: made.flatMap((entry) => notesOf(entry, qualities)),
        creditsFile: "CREDITS.txt",
        provenanceFile: "menu-maker-provenance.json",
        elapsedMs: Math.round(performance.now() - started) + 3800,
      };
    } finally {
      running = false;
    }
  };

  // ---- Styles ---------------------------------------------------------------------------------

  const stackOfStyle = (style: MassFxStyle, clear: string[]): MenuFxStack => {
    const effects: NonNullable<MenuFxStack["effects"]> = {};
    const seen = new Map<string, number>();
    for (const entry of style.effects) {
      const count = seen.get(entry.type) ?? 0;
      if (count >= maxMassFxInstances(entry.type)) {
        continue;
      }
      seen.set(entry.type, count + 1);
      effects[menuFxSlot(entry.type, count + 1)] = clone(entry);
    }
    for (const slot of clear) {
      effects[slot] ??= { none: true };
    }
    return { blending: clone(style.blending), globalLight: clone(style.globalLight), effects };
  };

  const nameOfFile = (path: string): string => (path.split(/[\\/]/).pop() ?? path).replace(/\.[^.]+$/, "");

  const importAsset = (path: string, request: MenuMakerImportRequest): MenuMakerAssetRecord => {
    const extension = (path.split(".").pop() ?? "").toLowerCase();
    if (!["png", "svg", "jpg", "jpeg", "webp"].includes(extension)) {
      throw new Error("This file is not a PNG, JPEG, WebP or SVG picture the app can read.");
    }
    const name = request.name ?? nameOfFile(path).replace(/[-_]+/g, " ");
    const id = `user-${(nextNumber += 1)}`;
    const credit: MenuMakerAssetCredit = { ...OWN_WORK, ...request.credit };
    const scheme = /ember|orange|fire/i.test(name) ? "ember" : /violet|purple/i.test(name) ? "violet" : /slate|dark/i.test(name) ? "slate" : "violet";
    let entry: MockAsset;
    if (request.kind === "template") {
      const shape: MenuMakerShape =
        request.template?.shape ??
        (/pill|long|wide/i.test(name) ? "long" : /tab/i.test(name) ? "tab" : /square|box/i.test(name) ? "roundedSquare" : /card/i.test(name) ? "card" : "circle");
      entry = templateAsset(id, name, shape, scheme, credit);
    } else {
      entry = pictureAsset(id, name, request.kind, /heart/i.test(name) ? "heart" : request.kind === "art" ? "logo" : "spark", extension === "svg" ? "svg" : "png", credit);
    }
    entry.record.format = extension === "svg" ? "svg" : "png";
    entry.record.addedAt = NOW;
    library.push(entry);
    return clone(entry.record);
  };

  const commands: Record<string, (args: Record<string, unknown>) => unknown> = {
    menu_maker_catalog: () => catalog,
    menu_maker_geode_kinds: () => GEODE_KINDS.map(({ prefix: _prefix, ...kind }) => kind),
    menu_maker_symbol_library: () => symbolManifest,
    menu_maker_preset_data: () => presetData,
    menu_maker_preset_symbols: ({ symbolSet }) =>
      catalog.sprites.flatMap((sprite) => presetSymbolOf(sprite, (symbolSet as string | null) ?? null) ?? []),
    menu_maker_symbol_svgs: async ({ ids }) => {
      const list = ids as string[];
      if (list.length > 600) {
        throw new Error("at most 600 symbols are read at once");
      }
      const svgs = await Promise.all(list.map(async (id) => ({ id, svg: await symbolSvg(id) })));
      return svgs.filter((entry): entry is { id: string; svg: string } => entry.svg !== null);
    },
    menu_maker_symbol_license: ({ set }) => symbolLicense(set as string),
    menu_maker_fonts: () => FONTS,

    menu_maker_new_project: ({ name }) => emptyProject(`project-${(nextNumber += 1)}`, String(name)),
    menu_maker_list_projects: ({ kind }) =>
      [...stores[kind as MenuMakerStoreKind].values()]
        .map(summary)
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    menu_maker_load_project: ({ kind, id }) => {
      const found = stores[kind as MenuMakerStoreKind].get(id as string);
      if (!found) {
        throw new Error("there is no Menu Maker project with this id");
      }
      return clone(found);
    },
    menu_maker_save_project: ({ kind, project }) => {
      const saved = { ...clone(project as MenuMakerProject), updatedAt: new Date().toISOString() };
      stores[kind as MenuMakerStoreKind].set(saved.id, saved);
      return summary(saved);
    },
    menu_maker_delete_project: ({ kind, id }) => {
      stores[kind as MenuMakerStoreKind].delete(id as string);
      return null;
    },
    menu_maker_apply_preset: ({ project, presetId }) => {
      const preset = stores.preset.get(presetId as string);
      if (!preset) {
        throw new Error("there is no Menu Maker project with this id");
      }
      const { global, families, kinds, groups, buttons } = clone(preset);
      return { ...(project as MenuMakerProject), global, families, kinds, groups, buttons };
    },
    menu_maker_reset_symbols: ({ project, sprites, force }) => {
      const next = clone(project as MenuMakerProject);
      for (const name of sprites as string[]) {
        const layer = { ...(next.buttons[name] ?? {}) };
        const symbol = { ...(layer.symbol ?? {}) };
        delete symbol.ref;
        if (force) {
          symbol.ref = "preset";
        }
        if (Object.keys(symbol).length > 0) {
          layer.symbol = symbol;
        } else {
          delete layer.symbol;
        }
        if (Object.keys(layer).length > 0) {
          next.buttons[name] = layer;
        } else {
          delete next.buttons[name];
        }
      }
      return next;
    },

    menu_maker_resolve: ({ project, sprites }) => resolveAll(project as MenuMakerProject, (sprites as string[] | null) ?? null),
    menu_maker_preview: ({ project, request }) => preview(project as MenuMakerProject, request as MenuMakerPreviewRequest),
    menu_maker_original_sprites: ({ request }) => originals(request as MenuMakerOriginalsRequest),

    menu_maker_library_list: () => library.map((entry) => clone(entry.record)),
    menu_maker_library_import: ({ path, request }) => importAsset(path as string, request as MenuMakerImportRequest),
    menu_maker_library_update: ({ id, update }) => {
      const entry = asset(id as string);
      if (!entry) {
        throw new Error("a picture of the library was changed outside the app; add it again");
      }
      const changes = update as MenuMakerAssetUpdate;
      entry.record = {
        ...entry.record,
        ...(changes.name !== undefined ? { name: changes.name } : {}),
        ...(changes.credit ? { credit: clone(changes.credit) } : {}),
        ...(changes.template ? { template: clone(changes.template) } : {}),
        sha256: `${entry.record.sha256.slice(0, 60)}${String((nextNumber += 1)).padStart(4, "0")}`,
      };
      return clone(entry.record);
    },
    menu_maker_library_remove: ({ id }) => {
      const index = library.findIndex((entry) => entry.record.id === id);
      if (index >= 0) {
        library.splice(index, 1);
      }
      return null;
    },
    menu_maker_library_preview: ({ id, maxSide }) => assetPicture(id as string, (maxSide as number) ?? 256),

    menu_maker_styles_list: () => clone(styles),
    menu_maker_style_save: ({ id, name, style }) => {
      const known = styles.find((entry) => entry.id === id);
      const now = new Date().toISOString();
      if (known) {
        known.name = String(name);
        known.style = clone(style as MassFxStyle);
        known.updatedAt = now;
        return clone(known);
      }
      const saved: MenuFxSavedStyle = {
        format: "tm2-menu-fx-style",
        schema: 1,
        id: `style-${(nextNumber += 1)}`,
        name: String(name),
        style: clone(style as MassFxStyle),
        createdAt: now,
        updatedAt: now,
      };
      styles.push(saved);
      return clone(saved);
    },
    menu_maker_style_delete: ({ id }) => {
      const index = styles.findIndex((entry) => entry.id === id);
      if (index >= 0) {
        styles.splice(index, 1);
      }
      return null;
    },
    menu_maker_style_export: ({ id }) => {
      if (!styles.some((entry) => entry.id === id)) {
        throw new Error("there is no saved style with this id");
      }
      return null;
    },
    menu_maker_style_import: ({ path }) => {
      const now = new Date().toISOString();
      const saved: MenuFxSavedStyle = {
        format: "tm2-menu-fx-style",
        schema: 1,
        id: `style-${(nextNumber += 1)}`,
        name: nameOfFile(path as string).replace(/[-_]+/g, " "),
        style: styleOf([effect("stroke", { size: 5, color: [255, 255, 255] }), effect("dropShadow", { distance: 10, size: 4, opacity: 70 })]),
        createdAt: now,
        updatedAt: now,
      };
      styles.push(saved);
      return clone(saved);
    },
    menu_maker_style_to_stack: ({ style, clear }) => stackOfStyle(style as MassFxStyle, (clear as string[]) ?? []),

    menu_maker_describe_source: ({ source }) => describeSource(source as MenuMakerSource),
    menu_maker_discover_geode: () => discoverGeode(),
    menu_maker_credits_preview: ({ project }) => creditsOf(project as MenuMakerProject),
    menu_maker_cancel: () => {
      cancelled = true;
      return null;
    },
  };

  return {
    commands: Object.keys(commands),
    invoke: async (command, args = {}) => {
      const run = commands[command];
      if (!run) {
        throw new Error(`the stand-in engine has no command ${command}`);
      }
      // The engine answers a moment later, never in the same tick.
      await wait(0);
      return clone(await run(args));
    },
    generate: (args, onProgress) => generate(args.request as MenuMakerGenerateRequest, onProgress),
    pickFiles: (kind) =>
      kind === "style"
        ? [`${HOME}/Downloads/paper-cut.json`]
        : [`${HOME}/Pictures/buttons/violet-circle.svg`, `${HOME}/Pictures/buttons/violet-pill.png`],
    pickFolder: () => `${HOME}/Packs/Aqua Menu Pack`,
    pickSaveFile: (defaultName) => `${HOME}/Documents/${defaultName}`,
  };
}
