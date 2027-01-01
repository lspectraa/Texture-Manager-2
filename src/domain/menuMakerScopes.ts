/**
 * Menu Maker's screen logic that needs no engine: which buttons a scope reaches, what a scope's
 * own layer says, and how to sum up what the engine resolved for those buttons.
 *
 * The engine alone decides what a button gets (`resolveMenuMakerButtons`). Nothing here works a
 * setting out: it reads the layer the user is editing, and it compares the sources the engine
 * reported with that layer to say "set here", "inherited from", "mixed" and "N buttons take
 * this from a stronger scope".
 */
import {
  MASS_FX_EFFECT_ORDER,
  MASS_FX_STYLE_DEFAULTS,
  maxMassFxInstances,
  type MassFxBlendingOptions,
  type MassFxEffect,
  type MassFxEffectKind,
  type MassFxGlobalLight,
  type MassFxStyle,
} from "./massFx";
import {
  countMenuFxChanges,
  isMenuMakerNone,
  menuFxSlot,
  parseMenuFxSlot,
  type MenuFxSlot,
  type MenuFxStack,
  type MenuFxTarget,
  type MenuMakerButtonState,
  type MenuMakerLayerSettings,
  type MenuMakerProject,
  type MenuMakerResolved,
  type MenuMakerResolvedButton,
  type MenuMakerSettingSource,
  type MenuMakerShape,
  type MenuMakerSymbolRef,
} from "./menuMaker";

// ---- Scopes --------------------------------------------------------------------------------

/** What the inspector edits: the whole menu, a family, a kind, a group of the user's, or buttons. */
export type MenuMakerScope =
  | { type: "global" }
  | { type: "family"; id: string }
  | { type: "kind"; id: string }
  | { type: "group"; id: string }
  | { type: "buttons"; names: string[] };

export const MENU_MAKER_GLOBAL_SCOPE: MenuMakerScope = { type: "global" };

export function menuMakerScopeKey(scope: MenuMakerScope): string {
  switch (scope.type) {
    case "global":
      return "global";
    case "buttons":
      return `buttons:${scope.names.join("|")}`;
    default:
      return `${scope.type}:${scope.id}`;
  }
}

/** The shapes a template can be made for. A button of another shape is art or a glyph. */
export const MENU_MAKER_TEMPLATE_SHAPES: readonly MenuMakerShape[] = [
  "circle",
  "roundedSquare",
  "card",
  "cross",
  "long",
  "tab",
];

/** The buttons of `buttons` a scope reaches. */
export function menuMakerScopeMembers(
  scope: MenuMakerScope,
  project: MenuMakerProject,
  buttons: readonly MenuMakerResolvedButton[],
): MenuMakerResolvedButton[] {
  switch (scope.type) {
    case "global":
      return [...buttons];
    case "family":
      return buttons.filter((entry) => entry.button.family === scope.id);
    case "kind":
      return buttons.filter((entry) => entry.button.kind === scope.id);
    case "group": {
      const members = new Set(project.groups.find((group) => group.id === scope.id)?.members ?? []);
      return buttons.filter((entry) => members.has(entry.button.name));
    }
    case "buttons": {
      const names = new Set(scope.names);
      return buttons.filter((entry) => names.has(entry.button.name));
    }
  }
}

// ---- Layers --------------------------------------------------------------------------------

/** Where a setting is in a layer: `["symbol", "ref"]`, `["menuFx", "template", "effects", "stroke"]`. */
export type MenuMakerSettingPath = readonly string[];

type Dict = Record<string, unknown>;

const isDict = (value: unknown): value is Dict =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** What `layer` says at `path`. `undefined`: nothing, a weaker layer decides. */
export function readMenuMakerSetting(layer: object | undefined, path: MenuMakerSettingPath): unknown {
  let at: unknown = layer;
  for (const key of path) {
    if (!isDict(at)) {
      return undefined;
    }
    at = at[key];
  }
  return at;
}

/**
 * `layer` with `value` at `path`. `undefined` takes the setting out, and with it every object
 * that is left empty, so a layer that says nothing is `{}` again.
 */
export function writeMenuMakerSetting<T extends object>(
  layer: T,
  path: MenuMakerSettingPath,
  value: unknown,
): T {
  const [key, ...rest] = path;
  if (key === undefined) {
    return layer;
  }
  const next: Dict = { ...(layer as Dict) };
  if (rest.length === 0) {
    if (value === undefined) {
      delete next[key];
    } else {
      next[key] = value;
    }
    return next as T;
  }
  const child = isDict(next[key]) ? (next[key] as Dict) : {};
  const written = writeMenuMakerSetting(child, rest, value);
  if (Object.keys(written).length === 0) {
    delete next[key];
  } else {
    next[key] = written;
  }
  return next as T;
}

/** The path of a setting for the buttons in one state, or for every state. */
export function menuMakerStatePath(
  path: MenuMakerSettingPath,
  state: MenuMakerButtonState | null | undefined,
): MenuMakerSettingPath {
  return state ? ["states", state, ...path] : path;
}

/** The layers a scope edits: one, or one per selected button. A button without settings has `{}`. */
export function menuMakerScopeLayers(
  project: MenuMakerProject,
  scope: MenuMakerScope,
): MenuMakerLayerSettings[] {
  switch (scope.type) {
    case "global":
      return [project.global];
    case "family":
      return [project.families[scope.id] ?? {}];
    case "kind":
      return [project.kinds[scope.id] ?? {}];
    case "group": {
      const group = project.groups.find((entry) => entry.id === scope.id);
      return group ? [group.set] : [];
    }
    case "buttons":
      return scope.names.map((name) => project.buttons[name] ?? {});
  }
}

const isEmptyLayer = (layer: MenuMakerLayerSettings): boolean => Object.keys(layer).length === 0;

function withLayer(
  layers: Record<string, MenuMakerLayerSettings>,
  id: string,
  update: (layer: MenuMakerLayerSettings) => MenuMakerLayerSettings,
): Record<string, MenuMakerLayerSettings> {
  const next = { ...layers };
  const layer = update(layers[id] ?? {});
  if (isEmptyLayer(layer)) {
    delete next[id];
  } else {
    next[id] = layer;
  }
  return next;
}

/** `project` with every layer of `scope` changed by `update`. A layer left empty is taken out. */
export function updateMenuMakerScope(
  project: MenuMakerProject,
  scope: MenuMakerScope,
  update: (layer: MenuMakerLayerSettings) => MenuMakerLayerSettings,
): MenuMakerProject {
  switch (scope.type) {
    case "global":
      return { ...project, global: update(project.global) };
    case "family":
      return { ...project, families: withLayer(project.families, scope.id, update) };
    case "kind":
      return { ...project, kinds: withLayer(project.kinds, scope.id, update) };
    case "group":
      return {
        ...project,
        groups: project.groups.map((group) =>
          group.id === scope.id ? { ...group, set: update(group.set) } : group,
        ),
      };
    case "buttons": {
      let buttons = project.buttons;
      for (const name of scope.names) {
        buttons = withLayer(buttons, name, update);
      }
      return { ...project, buttons };
    }
  }
}

/** `project` with one setting of `scope` set (`value`), set to none, or left to weaker layers. */
export function setMenuMakerSetting(
  project: MenuMakerProject,
  scope: MenuMakerScope,
  path: MenuMakerSettingPath,
  value: unknown,
): MenuMakerProject {
  return updateMenuMakerScope(project, scope, (layer) => writeMenuMakerSetting(layer, path, value));
}

/** `project` with one setting of several buttons set, each to a value of its own. */
export function setMenuMakerSettingEach(
  project: MenuMakerProject,
  path: MenuMakerSettingPath,
  values: readonly MenuMakerButtonValue<unknown>[],
): MenuMakerProject {
  let { buttons } = project;
  for (const { name, value } of values) {
    buttons = withLayer(buttons, name, (layer) => writeMenuMakerSetting(layer, path, value));
  }
  return { ...project, buttons };
}

function countStack(layer: MenuMakerLayerSettings): number {
  return countMenuFxChanges(layer.menuFx?.template) + countMenuFxChanges(layer.menuFx?.symbol);
}

/** How many settings a layer states, the ones for single states included. */
export function countMenuMakerSettings(layer: MenuMakerLayerSettings | undefined): number {
  if (!layer) {
    return 0;
  }
  const count = (group: object | undefined): number => Object.keys(group ?? {}).length;
  const template = layer.template ?? {};
  let total =
    (layer.mode === undefined ? 0 : 1) +
    (layer.tint === undefined ? 0 : 1) +
    (layer.art === undefined ? 0 : 1) +
    count(template) -
    (template.shapes === undefined ? 0 : 1) +
    count(template.shapes) +
    count(layer.symbol) +
    count(layer.label) +
    countStack(layer);
  for (const block of Object.values(layer.states ?? {})) {
    total += countMenuMakerSettings(block);
  }
  return total;
}

/** How many settings the layer of a scope states. Several buttons: the sum. */
export function countMenuMakerScopeSettings(project: MenuMakerProject, scope: MenuMakerScope): number {
  return menuMakerScopeLayers(project, scope).reduce(
    (total, layer) => total + countMenuMakerSettings(layer),
    0,
  );
}

/**
 * How many Menu FX settings a scope states for one part of the buttons: its effects, its blending
 * and its light, in the plain stack or in the stack of one state. Several buttons: the sum.
 */
export function countMenuMakerScopeFx(
  project: MenuMakerProject,
  scope: MenuMakerScope,
  state: MenuMakerButtonState | null,
  target: MenuFxTarget,
): number {
  return menuMakerScopeLayers(project, scope).reduce(
    (total, layer) =>
      total +
      countMenuFxChanges(
        readMenuMakerSetting(layer, menuMakerStatePath(["menuFx", target], state)) as MenuFxStack | undefined,
      ),
    0,
  );
}

// ---- What a scope says ---------------------------------------------------------------------

/** What the layer of a scope says about one setting. `mixed`: the selected buttons differ. */
export type MenuMakerLocal<T> =
  | { kind: "inherit" }
  | { kind: "none" }
  | { kind: "set"; value: T }
  | { kind: "mixed" };

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

export function menuMakerLocal<T>(
  layers: readonly MenuMakerLayerSettings[],
  path: MenuMakerSettingPath,
): MenuMakerLocal<T> {
  let found: MenuMakerLocal<T> | null = null;
  for (const layer of layers) {
    const stated = readMenuMakerSetting(layer, path);
    const local: MenuMakerLocal<T> =
      stated === undefined
        ? { kind: "inherit" }
        : isMenuMakerNone(stated)
          ? { kind: "none" }
          : { kind: "set", value: stated as T };
    if (found === null) {
      found = local;
    } else if (!same(found, local)) {
      return { kind: "mixed" };
    }
  }
  return found ?? { kind: "inherit" };
}

// ---- Sources and their strength ------------------------------------------------------------

/**
 * How strong a layer is. The engine's order: a button, the user's groups (higher in the list
 * first), the kind, the family, the catalog's defaults, the whole menu, what is built in.
 */
export function menuMakerSourceRank(source: MenuMakerSettingSource, project: MenuMakerProject): number {
  switch (source.layer) {
    case "builtIn":
    case "preset":
      return 0;
    case "global":
      return 1;
    case "catalog":
      return 2;
    case "family":
      return 3;
    case "kind":
      return 4;
    case "group": {
      const index = project.groups.findIndex((group) => group.id === source.id);
      const count = project.groups.length;
      // Between a kind (4) and a button (6); the group higher in the list is stronger.
      return 5 + (index < 0 ? 0 : (count - index) / (count + 1));
    }
    case "button":
      return 6;
  }
}

function scopeSource(scope: MenuMakerScope, project: MenuMakerProject): MenuMakerSettingSource {
  switch (scope.type) {
    case "global":
      return { layer: "global" };
    case "family":
      return { layer: "family", id: scope.id };
    case "kind":
      return { layer: "kind", id: scope.id };
    case "group":
      return {
        layer: "group",
        id: scope.id,
        name: project.groups.find((group) => group.id === scope.id)?.name ?? "",
      };
    case "buttons":
      return { layer: "button" };
  }
}

/** The scope a source is, to go there. `null` for what the app has built in. */
export function menuMakerScopeOfSource(
  source: MenuMakerSettingSource,
  button: string | null,
): MenuMakerScope | null {
  switch (source.layer) {
    case "global":
      return { type: "global" };
    case "family":
      return { type: "family", id: source.id };
    case "kind":
      return { type: "kind", id: source.id };
    case "group":
      return { type: "group", id: source.id };
    case "button":
      return button ? { type: "buttons", names: [button] } : null;
    default:
      return null;
  }
}

const sourceKey = (source: MenuMakerSettingSource): string => JSON.stringify(source);

// ---- Provenance ----------------------------------------------------------------------------

/** What one button has for a setting. `null`: none. */
export type MenuMakerButtonValue<T> = { name: string; value: T | null };

/** One setting at one scope: what is said here, and what the scope's buttons end up with. */
export type MenuMakerProvenance<T> = {
  local: MenuMakerLocal<T>;
  /** What the buttons get, when they agree. `null`: none, or they differ (`mixed`). */
  value: T | null;
  /**
   * The buttons this scope decides for get different values. There is no one value to show then:
   * a control says "mixed" and shows none.
   */
  mixed: boolean;
  /** What each of those buttons has, while they differ. Empty when they agree. */
  each: readonly MenuMakerButtonValue<T>[];
  /** The layer the value comes from when it is not said here. `null` when the buttons differ. */
  source: MenuMakerSettingSource | null;
  /** A layer said "none", as opposed to no layer saying anything. */
  cleared: boolean;
  /** Buttons of the scope that take this setting from a stronger scope. */
  overriddenBy: string[];
  /** Buttons the setting is about. */
  members: number;
  /**
   * The scope says nothing here, yet the engine's last answer still names this scope as the
   * source: it answers for the settings before the last change, and a newer answer is on its way.
   */
  pending: boolean;
};

const NOTHING: MenuMakerResolved<never> = {
  value: null,
  source: { layer: "builtIn" },
  state: null,
  cleared: false,
};

export function menuMakerProvenance<T>(input: {
  project: MenuMakerProject;
  scope: MenuMakerScope;
  /** Set to read and count the setting for the buttons of one state. */
  state?: MenuMakerButtonState | null;
  path: MenuMakerSettingPath;
  members: readonly MenuMakerResolvedButton[];
  resolved: (button: MenuMakerResolvedButton) => MenuMakerResolved<T> | null | undefined;
  /** `members` were resolved for the settings before the last change; a newer answer is asked for. */
  stale?: boolean;
  /** Other settings of the scope that give the same answer: one template for every shape and one per shape. */
  alsoHere?: readonly MenuMakerSettingPath[];
}): MenuMakerProvenance<T> {
  const { project, scope, state, path } = input;
  const layers = menuMakerScopeLayers(project, scope);
  const local = menuMakerLocal<T>(layers, menuMakerStatePath(path, state));
  const members = state
    ? input.members.filter((entry) => entry.button.state === state)
    : input.members;
  const own = scopeSource(scope, project);
  const rank = menuMakerSourceRank(own, project);
  const answers = members.map((entry) => ({
    name: entry.button.name,
    resolved: input.resolved(entry) ?? (NOTHING as MenuMakerResolved<T>),
  }));
  // A button of several selected ones has nothing stronger than itself.
  const overriddenBy =
    scope.type === "buttons"
      ? []
      : answers
          .filter((answer) => menuMakerSourceRank(answer.resolved.source, project) > rank)
          .map((answer) => answer.name);
  const stronger = new Set(overriddenBy);
  const decided = answers.filter((answer) => !stronger.has(answer.name));
  // When every button takes it from a stronger scope, show what those get.
  const shown = decided.length > 0 ? decided : answers;
  const first = shown[0]?.resolved;
  // Of several buttons, each may say something itself: that holds before the engine answers.
  const each = shown.map((answer): MenuMakerButtonValue<T> => {
    const stated =
      scope.type === "buttons"
        ? readMenuMakerSetting(project.buttons[answer.name], menuMakerStatePath(path, state))
        : undefined;
    return {
      name: answer.name,
      value: stated === undefined ? answer.resolved.value : isMenuMakerNone(stated) ? null : (stated as T),
    };
  });
  const agree = each.every((entry) => same(entry.value, each[0]?.value));
  const oneSource = shown.every(
    (answer) => first !== undefined && sourceKey(answer.resolved.source) === sourceKey(first.source),
  );
  const fromHere = local.kind === "set" || local.kind === "none";
  // An old answer gives a value from this scope's own settings for the state on screen, although
  // they say nothing of it any more.
  const saidElsewhere = (input.alsoHere ?? []).some(
    (other) => menuMakerLocal(layers, menuMakerStatePath(other, state)).kind !== "inherit",
  );
  const pending =
    input.stale === true &&
    local.kind === "inherit" &&
    !saidElsewhere &&
    answers.some(
      (answer) =>
        menuMakerSourceRank(answer.resolved.source, project) === rank &&
        (answer.resolved.state ?? null) === (state ?? null),
    );
  const mixed = !fromHere && !agree;
  return {
    local,
    // What the scope says itself holds at once: the engine's answer for it comes a moment later.
    value: local.kind === "set" ? local.value : local.kind === "none" || mixed ? null : (each[0]?.value ?? null),
    mixed,
    each: mixed ? each : [],
    source: fromHere ? own : oneSource && first ? first.source : null,
    cleared: local.kind === "none" || (!fromHere && agree && first?.cleared === true),
    overriddenBy,
    members: members.length,
    pending,
  };
}

/**
 * `provenance` with `fallback` where a button has none: for a setting where "none" and the value
 * the app starts with are the same thing, so that the two do not count as different values.
 */
export function menuMakerWithDefault<T>(provenance: MenuMakerProvenance<T>, fallback: T): MenuMakerProvenance<T> {
  if (!provenance.mixed) {
    return provenance.value === null ? { ...provenance, value: fallback } : provenance;
  }
  const each = provenance.each.map((entry) => ({ ...entry, value: entry.value ?? fallback }));
  const mixed = !each.every((entry) => same(entry.value, each[0]?.value));
  return { ...provenance, value: mixed ? null : (each[0]?.value ?? fallback), mixed, each: mixed ? each : [] };
}

/** One part of a setting that holds several values, like the color of an outline. */
export type MenuMakerPart<P> = {
  /** What the buttons have, when they agree. `null`: no button has the setting, or they differ. */
  value: P | null;
  mixed: boolean;
};

/**
 * One part of a setting. Buttons whose outlines differ can still have the same outline color:
 * only the parts that differ are mixed. A button without the setting differs from one that has it.
 */
export function menuMakerPart<T, P>(
  provenance: Pick<MenuMakerProvenance<T>, "value" | "mixed" | "each">,
  read: (value: T) => P,
): MenuMakerPart<P> {
  const of = (value: T | null): P | null => (value === null ? null : read(value));
  if (!provenance.mixed) {
    return { value: of(provenance.value), mixed: false };
  }
  const parts = provenance.each.map((entry) => of(entry.value));
  const mixed = !parts.every((part) => same(part, parts[0]));
  return { value: mixed ? null : (parts[0] ?? null), mixed };
}

/**
 * The first button that has the setting, and what it has: where a control that shows a value
 * starts from while the buttons differ. `null`: no button has any.
 */
export function menuMakerFirstValue<T>(
  provenance: Pick<MenuMakerProvenance<T>, "each">,
): { name: string; value: T } | null {
  for (const { name, value } of provenance.each) {
    if (value !== null) {
      return { name, value };
    }
  }
  return null;
}

/** Every setting the engine resolved for a button, to look at their sources. */
export function menuMakerResolvedSettings(button: MenuMakerResolvedButton): MenuMakerResolved<unknown>[] {
  return [
    button.mode,
    button.template,
    button.templateVariant,
    button.templateScale,
    button.templateTint,
    button.templateHue,
    button.templateSaturation,
    button.templateBrightness,
    button.symbolSet,
    button.symbol,
    button.symbolScale,
    button.symbolPadding,
    button.symbolOffset,
    button.symbolRotation,
    button.symbolFlip,
    button.tint,
    button.labelText,
    button.labelFont,
    button.labelWeight,
    button.labelItalic,
    button.labelColor,
    button.labelScale,
    button.labelStroke,
    button.labelShadow,
    button.art,
    button.menuFxTemplate.blending,
    button.menuFxTemplate.globalLight,
    ...button.menuFxTemplate.effects,
    button.menuFxSymbol.blending,
    button.menuFxSymbol.globalLight,
    ...button.menuFxSymbol.effects,
  ];
}

/** The strongest layer of the user's that gives `button` any setting. `null`: none does. */
export function menuMakerStrongestSource(
  button: MenuMakerResolvedButton,
  project: MenuMakerProject,
): MenuMakerSettingSource | null {
  let best: MenuMakerSettingSource | null = null;
  let bestRank = 0;
  for (const setting of menuMakerResolvedSettings(button)) {
    const { source } = setting;
    if (source.layer === "builtIn" || source.layer === "preset" || source.layer === "catalog") {
      continue;
    }
    const rank = menuMakerSourceRank(source, project);
    if (rank > bestRank) {
      best = source;
      bestRank = rank;
    }
  }
  return best;
}

// ---- Menu FX -------------------------------------------------------------------------------

const resolvedFx = (button: MenuMakerResolvedButton, target: MenuFxTarget) =>
  target === "template" ? button.menuFxTemplate : button.menuFxSymbol;

export type MenuFxRow = {
  slot: MenuFxSlot;
  kind: MassFxEffectKind;
  /** 1 for the first effect of its kind. */
  instance: number;
  provenance: MenuMakerProvenance<MassFxEffect>;
};

type FxInput = {
  project: MenuMakerProject;
  scope: MenuMakerScope;
  state?: MenuMakerButtonState | null;
  target: MenuFxTarget;
  members: readonly MenuMakerResolvedButton[];
  /** `members` were resolved for the settings before the last change. */
  stale?: boolean;
};

/** The effects of one part at a scope: every effect this layer or a button of the scope names. */
export function menuFxRows(input: FxInput): MenuFxRow[] {
  const { project, scope, state, target, members } = input;
  const slots = new Set<MenuFxSlot>();
  for (const layer of menuMakerScopeLayers(project, scope)) {
    const effects = readMenuMakerSetting(layer, menuMakerStatePath(["menuFx", target, "effects"], state));
    for (const slot of Object.keys(isDict(effects) ? effects : {})) {
      slots.add(slot);
    }
  }
  for (const member of members) {
    for (const effect of resolvedFx(member, target).effects) {
      slots.add(effect.slot);
    }
  }
  const rows: MenuFxRow[] = [];
  for (const slot of slots) {
    const parsed = parseMenuFxSlot(slot, MASS_FX_EFFECT_ORDER);
    if (!parsed) {
      continue;
    }
    rows.push({
      slot,
      kind: parsed.kind,
      instance: parsed.instance,
      provenance: menuMakerProvenance<MassFxEffect>({
        project,
        scope,
        state,
        path: ["menuFx", target, "effects", slot],
        members,
        resolved: (button) => resolvedFx(button, target).effects.find((effect) => effect.slot === slot),
        stale: input.stale,
      }),
    });
  }
  const order = (kind: MassFxEffectKind): number => MASS_FX_EFFECT_ORDER.indexOf(kind);
  return rows.sort((a, b) => order(a.kind) - order(b.kind) || a.instance - b.instance);
}

export function menuFxBlending(input: FxInput): MenuMakerProvenance<MassFxBlendingOptions> {
  return menuMakerProvenance<MassFxBlendingOptions>({
    ...input,
    path: ["menuFx", input.target, "blending"],
    resolved: (button) => resolvedFx(button, input.target).blending,
  });
}

export function menuFxGlobalLight(input: FxInput): MenuMakerProvenance<MassFxGlobalLight> {
  return menuMakerProvenance<MassFxGlobalLight>({
    ...input,
    path: ["menuFx", input.target, "globalLight"],
    resolved: (button) => resolvedFx(button, input.target).globalLight,
  });
}

/** The name of the next effect of `kind` that can be added, or `null` when the kind is full. */
export function nextMenuFxSlot(rows: readonly MenuFxRow[], kind: MassFxEffectKind): MenuFxSlot | null {
  const taken = new Set(rows.filter((row) => row.kind === kind).map((row) => row.instance));
  for (let instance = 1; instance <= maxMassFxInstances(kind); instance += 1) {
    if (!taken.has(instance)) {
      return menuFxSlot(kind, instance);
    }
  }
  return null;
}

/** The effects the buttons of a scope end up with on one part, as a style that can be saved. */
export function menuFxStyleOfRows(
  rows: readonly MenuFxRow[],
  blending: MassFxBlendingOptions | null,
  globalLight: MassFxGlobalLight | null,
): MassFxStyle {
  return {
    blending: blending ?? MASS_FX_STYLE_DEFAULTS.blending,
    globalLight: globalLight ?? MASS_FX_STYLE_DEFAULTS.globalLight,
    effects: rows.flatMap((row) => (row.provenance.value ? [row.provenance.value] : [])),
  };
}

// ---- Symbols -------------------------------------------------------------------------------

export type MenuMakerSymbolRefParts =
  | { kind: "preset" }
  | { kind: "bundled"; id: string; set: string; name: string }
  | { kind: "user"; asset: string };

export function parseMenuMakerSymbolRef(ref: MenuMakerSymbolRef): MenuMakerSymbolRefParts {
  if (ref === "preset") {
    return { kind: "preset" };
  }
  const colon = ref.indexOf(":");
  const set = colon < 0 ? "" : ref.slice(0, colon);
  const name = ref.slice(colon + 1);
  return set === "user" ? { kind: "user", asset: name } : { kind: "bundled", id: ref, set, name };
}

/** A bundled symbol's name as words: `arrow-fat-left` is "arrow fat left". */
export function menuMakerSymbolWords(name: string): string {
  return (name.split("/").pop() ?? name).replace(/[-_]+/g, " ");
}

// ---- Groups --------------------------------------------------------------------------------

/** The longest name the engine takes for a menu or a group, in characters. */
export const MENU_MAKER_MAX_NAME = 80;

/** An id no group of the project has. */
export function newMenuMakerGroupId(project: MenuMakerProject): string {
  const taken = new Set(project.groups.map((group) => group.id));
  for (let number = project.groups.length + 1; ; number += 1) {
    const id = `group-${number}`;
    if (!taken.has(id)) {
      return id;
    }
  }
}

/** `project` with a new group on top of the list: the strongest one. */
export function addMenuMakerGroup(
  project: MenuMakerProject,
  name: string,
  members: readonly string[],
): { project: MenuMakerProject; id: string } {
  const id = newMenuMakerGroupId(project);
  return {
    id,
    project: {
      ...project,
      groups: [{ id, name, members: [...new Set(members)], set: {} }, ...project.groups],
    },
  };
}

/** `project` with a group one place up (stronger) or down (weaker). */
export function moveMenuMakerGroup(project: MenuMakerProject, id: string, direction: -1 | 1): MenuMakerProject {
  const index = project.groups.findIndex((group) => group.id === id);
  const target = index + direction;
  if (index < 0 || target < 0 || target >= project.groups.length) {
    return project;
  }
  const groups = [...project.groups];
  [groups[index], groups[target]] = [groups[target], groups[index]];
  return { ...project, groups };
}

export function removeMenuMakerGroup(project: MenuMakerProject, id: string): MenuMakerProject {
  return { ...project, groups: project.groups.filter((group) => group.id !== id) };
}

/** `project` with `names` added to or taken out of a group. */
export function setMenuMakerGroupMembers(
  project: MenuMakerProject,
  id: string,
  names: readonly string[],
  member: boolean,
): MenuMakerProject {
  const changed = new Set(names);
  return {
    ...project,
    groups: project.groups.map((group) => {
      if (group.id !== id) {
        return group;
      }
      const kept = group.members.filter((name) => !changed.has(name));
      return { ...group, members: member ? [...kept, ...changed] : kept };
    }),
  };
}

// ---- Undo and redo -------------------------------------------------------------------------

export const MENU_MAKER_HISTORY_LIMIT = 100;

export type MenuMakerHistory = {
  past: MenuMakerProject[];
  present: MenuMakerProject | null;
  future: MenuMakerProject[];
  /** What the last change was to, so that dragging one slider is one step. */
  lastKey: string | null;
  /** The project as it was saved last. `null`: never saved. */
  saved: MenuMakerProject | null;
};

export type MenuMakerHistoryAction =
  /** Another project is opened: nothing to undo. */
  | { type: "open"; project: MenuMakerProject | null; saved: boolean }
  | { type: "set"; project: MenuMakerProject; key?: string }
  | { type: "undo" }
  | { type: "redo" }
  | { type: "settle" }
  /** `project` was written to disk. What changed while that took a moment is not in it. */
  | { type: "saved"; project: MenuMakerProject };

export const EMPTY_MENU_MAKER_HISTORY: MenuMakerHistory = {
  past: [],
  present: null,
  future: [],
  lastKey: null,
  saved: null,
};

export function menuMakerHistoryReducer(
  state: MenuMakerHistory,
  action: MenuMakerHistoryAction,
): MenuMakerHistory {
  switch (action.type) {
    case "open":
      return {
        past: [],
        present: action.project,
        future: [],
        lastKey: null,
        saved: action.saved ? action.project : null,
      };
    case "set": {
      if (state.present === null || action.project === state.present) {
        return state.present === null ? { ...state, present: action.project } : state;
      }
      const key = action.key ?? null;
      // More of the change that was just made: the step it started stays the one to undo.
      if (key !== null && key === state.lastKey && state.past.length > 0) {
        return { ...state, present: action.project, future: [] };
      }
      return {
        ...state,
        past: [...state.past, state.present].slice(-MENU_MAKER_HISTORY_LIMIT),
        present: action.project,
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
        past: [...state.past, state.present].slice(-MENU_MAKER_HISTORY_LIMIT),
        present: next,
        future: state.future.slice(1),
        lastKey: null,
      };
    }
    case "settle":
      return state.lastKey === null ? state : { ...state, lastKey: null };
    case "saved":
      // Another menu was opened meanwhile: its changes are not the ones that were saved.
      if (state.present?.id !== action.project.id) {
        return state;
      }
      return { ...state, saved: action.project, lastKey: null };
  }
}

export function menuMakerHasUnsavedChanges(history: MenuMakerHistory): boolean {
  return history.present !== null && history.present !== history.saved;
}
