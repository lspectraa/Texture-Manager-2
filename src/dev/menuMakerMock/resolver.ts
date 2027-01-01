/**
 * A stand-in for the engine's resolver (`src-tauri/src/core/menu_maker/resolver.rs`), for the
 * browser: the same order of layers and the same rules, so the screen shows what it would show
 * in the app. Development only. The engine is the one that decides in the app.
 */
import { MASS_FX_EFFECT_ORDER, type MassFxEffect } from "../../domain/massFx";
import {
  isMenuMakerNone,
  parseMenuFxSlot,
  type MenuFxResolved,
  type MenuFxResolvedEffect,
  type MenuFxTarget,
  type MenuMakerButtonInfo,
  type MenuMakerButtonMode,
  type MenuMakerCatalogSprite,
  type MenuMakerLayerSettings,
  type MenuMakerProject,
  type MenuMakerResolved,
  type MenuMakerResolvedButton,
  type MenuMakerSettingSource,
  type MenuMakerSymbolPick,
} from "../../domain/menuMaker";
import { GEODE_KINDS, isTrademarkSymbol, kindById, presetSymbolOf, spriteByName, symbolById } from "./data";

export function catalogButton(sprite: MenuMakerCatalogSprite): MenuMakerButtonInfo {
  const kind = kindById.get(sprite.kind);
  if (!kind) {
    throw new Error(`the catalog has no kind ${sprite.kind}`);
  }
  return {
    name: sprite.name,
    kind: kind.id,
    family: kind.family,
    shape: kind.shape,
    contents: kind.contents,
    state: sprite.state,
    defaultMode: kind.defaultMode,
    enabledInV1: kind.enabledInV1,
    notInV1Reason: kind.notInV1Reason ?? null,
    brand: sprite.brand === true,
    label: sprite.label ?? null,
    noSymbol: sprite.noSymbol === true,
    cataloged: true,
  };
}

/** A frame of a mod's sheet as a button, as `geode.rs` reads its name. */
export function geodeButton(name: string): MenuMakerButtonInfo {
  const file = name.startsWith("geode.loader/") ? name.slice("geode.loader/".length) : null;
  const kind =
    GEODE_KINDS.find((entry) => entry.prefix !== null && file !== null && file.startsWith(entry.prefix)) ??
    GEODE_KINDS[GEODE_KINDS.length - 1];
  const last = name.replace(/\.png$/, "").split("_").pop() ?? "";
  const isBase = kind.prefix !== null;
  return {
    name,
    kind: kind.id,
    family: "geode",
    shape: kind.shape,
    contents: isBase ? "none" : "art",
    state: last.startsWith("Unselected") ? "off" : last === "Selected" ? "on" : "normal",
    defaultMode: kind.defaultMode,
    enabledInV1: true,
    notInV1Reason: null,
    brand: false,
    label: null,
    noSymbol: false,
    cataloged: false,
  };
}

type Layer = { settings: MenuMakerLayerSettings; source: MenuMakerSettingSource };
/** `undefined`: the layer says nothing. `null`: it says "none". */
type Stated<T> = T | null | undefined;

function stated<T>(setting: unknown): Stated<T> {
  if (setting === undefined) {
    return undefined;
  }
  return isMenuMakerNone(setting) ? null : (setting as T);
}

function pick<T>(
  layers: readonly Layer[],
  state: MenuMakerButtonInfo["state"],
  get: (layer: MenuMakerLayerSettings) => Stated<T>,
): MenuMakerResolved<T> | null {
  for (const layer of layers) {
    const block = layer.settings.states?.[state];
    const forState = block ? get(block) : undefined;
    const value = forState !== undefined ? forState : get(layer.settings);
    if (value !== undefined) {
      return {
        value,
        source: layer.source,
        state: forState !== undefined ? state : null,
        cleared: value === null,
      };
    }
  }
  return null;
}

const builtIn = <T>(value: T | null): MenuMakerResolved<T> => ({
  value,
  source: { layer: "builtIn" },
  state: null,
  cleared: false,
});

const clamp = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, value));

function resolveFx(layers: readonly Layer[], state: MenuMakerButtonInfo["state"], target: MenuFxTarget): MenuFxResolved {
  const slots = new Set<string>();
  for (const layer of layers) {
    for (const block of [layer.settings, layer.settings.states?.[state]]) {
      for (const slot of Object.keys(block?.menuFx?.[target]?.effects ?? {})) {
        slots.add(slot);
      }
    }
  }
  const effects: MenuFxResolvedEffect[] = [];
  for (const slot of slots) {
    const parsed = parseMenuFxSlot(slot, MASS_FX_EFFECT_ORDER);
    const resolved = parsed
      ? pick<MassFxEffect>(layers, state, (layer) => stated(layer.menuFx?.[target]?.effects?.[slot]))
      : null;
    if (parsed && resolved) {
      effects.push({ slot, ...resolved });
    }
  }
  const order = (slot: string): number => {
    const parsed = parseMenuFxSlot(slot, MASS_FX_EFFECT_ORDER);
    return parsed ? MASS_FX_EFFECT_ORDER.indexOf(parsed.kind) * 100 + parsed.instance : 0;
  };
  effects.sort((a, b) => order(a.slot) - order(b.slot));
  return {
    blending: pick(layers, state, (layer) => stated(layer.menuFx?.[target]?.blending)) ?? builtIn<never>(null),
    globalLight: pick(layers, state, (layer) => stated(layer.menuFx?.[target]?.globalLight)) ?? builtIn<never>(null),
    effects,
  };
}

/** What `project` gives `button`. */
export function resolveButton(project: MenuMakerProject, button: MenuMakerButtonInfo): MenuMakerResolvedButton {
  // The catalog's defaults for the sprite and for its kind.
  const spriteDefaults: MenuMakerLayerSettings = {};
  if (button.brand) {
    spriteDefaults.mode = "keepOriginal";
  }
  if (button.label !== null) {
    spriteDefaults.label = { text: button.label };
  }
  if (button.noSymbol) {
    spriteDefaults.symbol = { ref: { none: true } };
  }
  const kindDefaults: MenuMakerLayerSettings = {};
  if (button.defaultMode === "keepOriginal") {
    kindDefaults.mode = "keepOriginal";
  }
  if (button.contents !== "symbol" && button.contents !== "symbolText") {
    kindDefaults.symbol = { ref: { none: true } };
  }

  const layers: Layer[] = [];
  const own = project.buttons[button.name];
  if (own) {
    layers.push({ settings: own, source: { layer: "button" } });
  }
  const groups: string[] = [];
  for (const group of project.groups) {
    if (group.members.includes(button.name)) {
      groups.push(group.id);
      layers.push({ settings: group.set, source: { layer: "group", id: group.id, name: group.name } });
    }
  }
  layers.push({ settings: project.kinds[button.kind] ?? {}, source: { layer: "kind", id: button.kind } });
  layers.push({ settings: project.families[button.family] ?? {}, source: { layer: "family", id: button.family } });
  layers.push({ settings: spriteDefaults, source: { layer: "catalog", level: "sprite" } });
  layers.push({ settings: kindDefaults, source: { layer: "catalog", level: "kind" } });
  layers.push({ settings: project.global, source: { layer: "global" } });

  const { state, shape } = button;
  const take = <T>(get: (layer: MenuMakerLayerSettings) => unknown): MenuMakerResolved<T> =>
    pick<T>(layers, state, (layer) => stated<T>(get(layer))) ?? builtIn<T>(null);
  const number = (get: (layer: MenuMakerLayerSettings) => unknown, low: number, high: number) => {
    const resolved = take<number>(get);
    return { ...resolved, value: resolved.value === null ? null : clamp(resolved.value, low, high) };
  };

  const mode =
    pick<MenuMakerButtonMode>(layers, state, (layer) => stated(layer.mode)) ?? builtIn(button.defaultMode);
  // One template for every shape beats a template for the button's shape in the same layer.
  const template = take<string>((layer) =>
    layer.template?.id !== undefined ? layer.template.id : layer.template?.shapes?.[shape],
  );
  const symbolSet = pick<string>(layers, state, (layer) => stated(layer.symbol?.set)) ?? builtIn("phosphor");
  const sprite = button.cataloged ? spriteByName.get(button.name) : undefined;
  const preset = sprite ? presetSymbolOf(sprite, symbolSet.value) : null;
  const symbol =
    pick<string>(layers, state, (layer) => stated(layer.symbol?.ref)) ??
    (preset
      ? { value: "preset", source: { layer: "preset" as const, level: preset.level }, state: null, cleared: false }
      : builtIn<string>(null));

  let symbolPick: MenuMakerSymbolPick = { kind: "none" };
  if (symbol.value === "preset") {
    if (preset) {
      symbolPick = {
        kind: "bundled",
        id: preset.symbol,
        set: preset.set,
        fromPreset: true,
        setFallback: preset.setFallback,
        trademark: preset.trademark,
      };
    }
  } else if (symbol.value?.startsWith("user:")) {
    symbolPick = { kind: "user", asset: symbol.value.slice("user:".length) };
  } else if (symbol.value) {
    const record = symbolById.get(symbol.value);
    symbolPick = record
      ? {
          kind: "bundled",
          id: symbol.value,
          set: record.set,
          fromPreset: false,
          setFallback: false,
          trademark: isTrademarkSymbol(record),
        }
      : { kind: "missing", id: symbol.value };
  }

  const labelText = take<string>((layer) => layer.label?.text);
  const art = take<string>((layer) => layer.art);
  const hasSymbol = symbolPick.kind !== "none";
  const hasLabel = (labelText.value ?? "").trim() !== "";
  const keep = (reason: "notInV1" | "keepOriginal" | "noTemplate" | "noArt" | "nothingToDraw") =>
    ({ kind: "keep", reason }) as const;
  const generate = { kind: "generate" } as const;
  let outcome: MenuMakerResolvedButton["outcome"];
  if (!button.enabledInV1) {
    outcome = keep("notInV1");
  } else {
    switch (mode.value ?? "keepOriginal") {
      case "keepOriginal":
        outcome = keep("keepOriginal");
        break;
      case "customArt":
        outcome = art.value === null ? keep("noArt") : generate;
        break;
      case "baseOnly":
        outcome = template.value !== null ? generate : keep(template.cleared ? "nothingToDraw" : "noTemplate");
        break;
      case "compose":
        if (template.value === null && !template.cleared) {
          outcome = keep("noTemplate");
        } else if (template.value !== null) {
          outcome = generate;
        } else {
          outcome = hasSymbol || hasLabel ? generate : keep("nothingToDraw");
        }
        break;
      default:
        outcome = hasSymbol || hasLabel ? generate : keep("nothingToDraw");
    }
  }

  const offset = take<[number, number]>((layer) => layer.symbol?.offset);
  const weight = take<number>((layer) => layer.label?.weight);
  return {
    button,
    groups,
    mode,
    template,
    templateVariant: take((layer) => layer.template?.variant),
    templateScale: number((layer) => layer.template?.scale, 0.1, 2),
    templateTint: take((layer) => layer.template?.tint),
    templateHue: number((layer) => layer.template?.hue, -180, 180),
    templateSaturation: number((layer) => layer.template?.saturation, -1, 1),
    templateBrightness: number((layer) => layer.template?.brightness, -1, 1),
    symbolSet,
    symbol,
    symbolScale: number((layer) => layer.symbol?.scale, 0.1, 4),
    symbolPadding: number((layer) => layer.symbol?.padding, 0, 0.45),
    symbolOffset: {
      ...offset,
      value: offset.value ? [clamp(offset.value[0], -1, 1), clamp(offset.value[1], -1, 1)] : null,
    },
    symbolRotation: number((layer) => layer.symbol?.rotation, -360, 360),
    symbolFlip: take((layer) => layer.symbol?.flip),
    tint: pick<string>(layers, state, (layer) => stated(layer.tint)) ?? builtIn("#ffffff"),
    labelText,
    labelFont: take((layer) => layer.label?.font),
    labelWeight: { ...weight, value: weight.value === null ? null : clamp(weight.value, 100, 900) },
    labelItalic: take((layer) => layer.label?.italic),
    labelColor: take((layer) => layer.label?.color),
    labelScale: number((layer) => layer.label?.scale, 0.1, 4),
    labelStroke: take((layer) => layer.label?.stroke),
    labelShadow: take((layer) => layer.label?.shadow),
    menuFxTemplate: resolveFx(layers, state, "template"),
    menuFxSymbol: resolveFx(layers, state, "symbol"),
    art,
    preset,
    symbolPick,
    outcome,
  };
}
