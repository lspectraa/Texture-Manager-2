import { describe, expect, it } from "vitest";
import { defaultMassFxEffect, type MassFxEffect } from "./massFx";
import {
  MENU_MAKER_NONE,
  type MenuFxResolved,
  type MenuMakerButtonState,
  type MenuMakerProject,
  type MenuMakerResolved,
  type MenuMakerResolvedButton,
  type MenuMakerSettingSource,
} from "./menuMaker";
import {
  EMPTY_MENU_MAKER_HISTORY,
  MENU_MAKER_HISTORY_LIMIT,
  addMenuMakerGroup,
  countMenuMakerSettings,
  menuFxRows,
  menuFxStyleOfRows,
  menuMakerFirstValue,
  menuMakerHasUnsavedChanges,
  menuMakerHistoryReducer,
  menuMakerLocal,
  menuMakerPart,
  menuMakerProvenance,
  menuMakerScopeKey,
  menuMakerScopeMembers,
  menuMakerSourceRank,
  menuMakerStatePath,
  menuMakerStrongestSource,
  menuMakerSymbolWords,
  moveMenuMakerGroup,
  nextMenuFxSlot,
  parseMenuMakerSymbolRef,
  readMenuMakerSetting,
  removeMenuMakerGroup,
  setMenuMakerGroupMembers,
  menuMakerWithDefault,
  setMenuMakerSetting,
  setMenuMakerSettingEach,
  writeMenuMakerSetting,
} from "./menuMakerScopes";

const BUILT_IN: MenuMakerSettingSource = { layer: "builtIn" };

function got<T>(value: T | null, source: MenuMakerSettingSource = BUILT_IN, cleared = false): MenuMakerResolved<T> {
  return { value, source, state: null, cleared };
}

const NO_FX: MenuFxResolved = { blending: got<never>(null), globalLight: got<never>(null), effects: [] };

function button(
  name: string,
  kind: string,
  family: string,
  changes: Partial<MenuMakerResolvedButton> = {},
  state: MenuMakerButtonState = "normal",
): MenuMakerResolvedButton {
  return {
    button: {
      name,
      kind,
      family,
      shape: "circle",
      contents: "symbol",
      state,
      defaultMode: "compose",
      enabledInV1: true,
      notInV1Reason: null,
      brand: false,
      label: null,
      noSymbol: false,
      cataloged: true,
    },
    groups: [],
    mode: got("compose"),
    template: got<string>(null),
    templateVariant: got<MenuMakerButtonState>(null),
    templateScale: got(1),
    templateTint: got<string>(null),
    templateHue: got<number>(null),
    templateSaturation: got<number>(null),
    templateBrightness: got<number>(null),
    symbolSet: got("phosphor"),
    symbol: got("preset", { layer: "preset", level: "sprite" }),
    symbolScale: got(1),
    symbolPadding: got(0.1),
    symbolOffset: got<[number, number]>([0, 0]),
    symbolRotation: got(0),
    symbolFlip: got("none"),
    tint: got("#ffffff"),
    labelText: got<string>(null),
    labelFont: got<string>(null),
    labelWeight: got(700),
    labelItalic: got(false),
    labelColor: got("#ffffff"),
    labelScale: got(1),
    labelStroke: got<never>(null),
    labelShadow: got<never>(null),
    menuFxTemplate: NO_FX,
    menuFxSymbol: NO_FX,
    art: got<string>(null),
    preset: null,
    symbolPick: { kind: "none" },
    outcome: { kind: "keep", reason: "noTemplate" },
    ...changes,
  };
}

function project(changes: Partial<MenuMakerProject> = {}): MenuMakerProject {
  return {
    schema: 1,
    id: "p1",
    name: "Test",
    catalogVersion: "1",
    presetVersion: "1",
    createdAt: "",
    updatedAt: "",
    source: { kind: "gameInstall" },
    geode: { enabled: false },
    global: {},
    families: {},
    kinds: {},
    groups: [],
    buttons: {},
    ...changes,
  };
}

describe("Menu Maker scopes", () => {
  const buttons = [
    button("a.png", "round.symbol", "round"),
    button("b.png", "round.symbol", "round"),
    button("c.png", "round.text", "round"),
    button("d.png", "square.tool", "square"),
  ];

  it("lists the buttons a scope reaches", () => {
    const menu = project({ groups: [{ id: "g1", name: "Mine", members: ["d.png", "a.png"], set: {} }] });
    const names = (scope: Parameters<typeof menuMakerScopeMembers>[0]): string[] =>
      menuMakerScopeMembers(scope, menu, buttons).map((entry) => entry.button.name);
    expect(names({ type: "global" })).toEqual(["a.png", "b.png", "c.png", "d.png"]);
    expect(names({ type: "family", id: "round" })).toEqual(["a.png", "b.png", "c.png"]);
    expect(names({ type: "kind", id: "round.symbol" })).toEqual(["a.png", "b.png"]);
    expect(names({ type: "group", id: "g1" })).toEqual(["a.png", "d.png"]);
    expect(names({ type: "buttons", names: ["c.png", "nope.png"] })).toEqual(["c.png"]);
  });

  it("gives every scope a key of its own", () => {
    expect(menuMakerScopeKey({ type: "global" })).toBe("global");
    expect(menuMakerScopeKey({ type: "kind", id: "round.symbol" })).toBe("kind:round.symbol");
    expect(menuMakerScopeKey({ type: "buttons", names: ["a.png", "b.png"] })).toBe("buttons:a.png|b.png");
  });
});

describe("Menu Maker layers", () => {
  it("writes a setting, and takes out what is left empty when it is reset", () => {
    const layer = writeMenuMakerSetting({}, ["symbol", "ref"], "lucide:star");
    expect(layer).toEqual({ symbol: { ref: "lucide:star" } });
    const two = writeMenuMakerSetting(layer, ["symbol", "scale"], 1.2);
    expect(readMenuMakerSetting(two, ["symbol", "scale"])).toBe(1.2);
    const one = writeMenuMakerSetting(two, ["symbol", "ref"], undefined);
    expect(one).toEqual({ symbol: { scale: 1.2 } });
    expect(writeMenuMakerSetting(one, ["symbol", "scale"], undefined)).toEqual({});
  });

  it("puts a setting for one state under that state", () => {
    expect(menuMakerStatePath(["tint"], null)).toEqual(["tint"]);
    expect(menuMakerStatePath(["tint"], "disabled")).toEqual(["states", "disabled", "tint"]);
  });

  it("edits the layer of the scope and drops a layer that says nothing", () => {
    let menu = project();
    menu = setMenuMakerSetting(menu, { type: "kind", id: "round.symbol" }, ["tint"], "#ff0000");
    menu = setMenuMakerSetting(menu, { type: "buttons", names: ["a.png", "b.png"] }, ["mode"], "baseOnly");
    menu = setMenuMakerSetting(menu, { type: "global" }, ["symbol", "ref"], MENU_MAKER_NONE);
    expect(menu.kinds).toEqual({ "round.symbol": { tint: "#ff0000" } });
    expect(menu.buttons).toEqual({ "a.png": { mode: "baseOnly" }, "b.png": { mode: "baseOnly" } });
    expect(menu.global).toEqual({ symbol: { ref: { none: true } } });

    menu = setMenuMakerSetting(menu, { type: "kind", id: "round.symbol" }, ["tint"], undefined);
    menu = setMenuMakerSetting(menu, { type: "buttons", names: ["a.png"] }, ["mode"], undefined);
    expect(menu.kinds).toEqual({});
    expect(menu.buttons).toEqual({ "b.png": { mode: "baseOnly" } });
  });

  it("counts what a layer states, templates per shape, effects and states included", () => {
    expect(countMenuMakerSettings(undefined)).toBe(0);
    expect(
      countMenuMakerSettings({
        mode: "compose",
        tint: MENU_MAKER_NONE,
        template: { shapes: { circle: "t1", tab: "t2" }, scale: 0.9 },
        symbol: { ref: "preset", scale: 1.1 },
        label: { text: "Play" },
        menuFx: {
          template: { effects: { stroke: defaultMassFxEffect("stroke"), dropShadow: MENU_MAKER_NONE } },
          symbol: { blending: MENU_MAKER_NONE },
        },
        states: { disabled: { tint: "#888888" } },
      }),
    ).toBe(12);
  });

  it("says what the layers of a scope state about a setting", () => {
    expect(menuMakerLocal([{}], ["tint"])).toEqual({ kind: "inherit" });
    expect(menuMakerLocal([{ tint: "#ff0000" }], ["tint"])).toEqual({ kind: "set", value: "#ff0000" });
    expect(menuMakerLocal([{ tint: MENU_MAKER_NONE }], ["tint"])).toEqual({ kind: "none" });
    expect(menuMakerLocal([{ tint: "#ff0000" }, { tint: "#ff0000" }], ["tint"])).toEqual({
      kind: "set",
      value: "#ff0000",
    });
    expect(menuMakerLocal([{ tint: "#ff0000" }, {}], ["tint"])).toEqual({ kind: "mixed" });
  });
});

describe("Menu Maker provenance", () => {
  const groups = [
    { id: "top", name: "Top", members: [], set: {} },
    { id: "low", name: "Low", members: [], set: {} },
  ];

  it("orders the layers the way the engine does", () => {
    const menu = project({ groups });
    const rank = (source: MenuMakerSettingSource): number => menuMakerSourceRank(source, menu);
    const order: MenuMakerSettingSource[] = [
      { layer: "builtIn" },
      { layer: "global" },
      { layer: "catalog", level: "kind" },
      { layer: "family", id: "round" },
      { layer: "kind", id: "round.symbol" },
      { layer: "group", id: "low", name: "Low" },
      { layer: "group", id: "top", name: "Top" },
      { layer: "button" },
    ];
    for (let index = 1; index < order.length; index += 1) {
      expect(rank(order[index])).toBeGreaterThan(rank(order[index - 1]));
    }
    expect(rank({ layer: "preset", level: "sprite" })).toBe(rank({ layer: "builtIn" }));
  });

  it("names the weaker scope an inherited value comes from", () => {
    const menu = project({ global: { tint: "#00ff00" } });
    const members = [
      button("a.png", "round.symbol", "round", { tint: got("#00ff00", { layer: "global" }) }),
      button("b.png", "round.symbol", "round", { tint: got("#00ff00", { layer: "global" }) }),
    ];
    const result = menuMakerProvenance<string>({
      project: menu,
      scope: { type: "kind", id: "round.symbol" },
      path: ["tint"],
      members,
      resolved: (entry) => entry.tint,
    });
    expect(result.local).toEqual({ kind: "inherit" });
    expect(result.value).toBe("#00ff00");
    expect(result.source).toEqual({ layer: "global" });
    expect(result.mixed).toBe(false);
    expect(result.overriddenBy).toEqual([]);
    expect(result.members).toBe(2);
  });

  it("says set here, and counts the buttons a stronger scope decides for", () => {
    const menu = project({
      families: { round: { tint: "#ff0000" } },
      buttons: { "b.png": { tint: "#0000ff" } },
    });
    const members = [
      button("a.png", "round.symbol", "round", { tint: got("#ff0000", { layer: "family", id: "round" }) }),
      button("b.png", "round.symbol", "round", { tint: got("#0000ff", { layer: "button" }) }),
    ];
    const result = menuMakerProvenance<string>({
      project: menu,
      scope: { type: "family", id: "round" },
      path: ["tint"],
      members,
      resolved: (entry) => entry.tint,
    });
    expect(result.local).toEqual({ kind: "set", value: "#ff0000" });
    expect(result.value).toBe("#ff0000");
    expect(result.source).toEqual({ layer: "family", id: "round" });
    expect(result.overriddenBy).toEqual(["b.png"]);
    expect(result.mixed).toBe(false);
  });

  it("says none here, and none inherited, apart", () => {
    const here = menuMakerProvenance<string>({
      project: project({ kinds: { "round.symbol": { symbol: { ref: MENU_MAKER_NONE } } } }),
      scope: { type: "kind", id: "round.symbol" },
      path: ["symbol", "ref"],
      members: [
        button("a.png", "round.symbol", "round", {
          symbol: got<string>(null, { layer: "kind", id: "round.symbol" }, true),
        }),
      ],
      resolved: (entry) => entry.symbol,
    });
    expect(here.local).toEqual({ kind: "none" });
    expect(here.cleared).toBe(true);
    expect(here.value).toBeNull();

    const inherited = menuMakerProvenance<string>({
      project: project({ global: { symbol: { ref: MENU_MAKER_NONE } } }),
      scope: { type: "kind", id: "round.symbol" },
      path: ["symbol", "ref"],
      members: [button("a.png", "round.symbol", "round", { symbol: got<string>(null, { layer: "global" }, true) })],
      resolved: (entry) => entry.symbol,
    });
    expect(inherited.local).toEqual({ kind: "inherit" });
    expect(inherited.cleared).toBe(true);
    expect(inherited.source).toEqual({ layer: "global" });
  });

  it("shows what the scope says at once, while the engine still answers for the old settings", () => {
    // The engine's last answer: the symbol came from the global scope.
    const stale = [button("a.png", "round.symbol", "round", { symbol: got("lucide:star", { layer: "global" }) })];
    const off = menuMakerProvenance<string>({
      project: project({ buttons: { "a.png": { symbol: { ref: MENU_MAKER_NONE } } } }),
      scope: { type: "buttons", names: ["a.png"] },
      path: ["symbol", "ref"],
      members: stale,
      resolved: (entry) => entry.symbol,
    });
    expect(off.value).toBeNull();
    expect(off.cleared).toBe(true);
    expect(off.source).toEqual({ layer: "button" });

    const set = menuMakerProvenance<string>({
      project: project({ buttons: { "a.png": { symbol: { ref: "tabler:bolt" } } } }),
      scope: { type: "buttons", names: ["a.png"] },
      path: ["symbol", "ref"],
      members: stale,
      resolved: (entry) => entry.symbol,
    });
    expect(set.value).toBe("tabler:bolt");
    expect(set.mixed).toBe(false);
  });

  it("knows an answer of the engine that is older than a reset", () => {
    const scope = { type: "family", id: "round" } as const;
    const ask = (members: MenuMakerResolvedButton[], state?: MenuMakerButtonState, stale = true) =>
      menuMakerProvenance<string>({
        // The family says nothing about the tint any more.
        project: project(),
        scope,
        state,
        path: ["tint"],
        members,
        resolved: (entry) => entry.tint,
        stale,
      });
    const fromFamily = [
      button("a.png", "round.symbol", "round", { tint: got("#111111", { layer: "family", id: "round" }) }),
    ];

    // The engine's last answer is from before the reset: the tint came from the family.
    const old = ask(fromFamily);
    expect(old.local.kind).toBe("inherit");
    expect(old.pending).toBe(true);
    // Nothing is said to be on its way when no newer answer was asked for.
    expect(ask(fromFamily, undefined, false).pending).toBe(false);

    // An old answer that names a weaker scope stands until the new one comes.
    const weaker = ask([button("a.png", "round.symbol", "round", { tint: got("#222222", { layer: "global" }) })]);
    expect(weaker.pending).toBe(false);
    expect(weaker.source).toEqual({ layer: "global" });

    // A stronger scope is not this scope.
    const stronger = ask([
      button("a.png", "round.symbol", "round", { tint: got("#333333", { layer: "kind", id: "round.symbol" }) }),
    ]);
    expect(stronger.pending).toBe(false);
    expect(stronger.overriddenBy).toEqual(["a.png"]);

    // The family's settings for one state are the family's: "Any State" inherits, truly.
    const forOn: MenuMakerResolved<string> = {
      value: "#444444",
      source: { layer: "family", id: "round" },
      state: "on",
      cleared: false,
    };
    const onButton = button("b.png", "round.toggle", "round", { tint: forOn }, "on");
    expect(ask([onButton]).pending).toBe(false);
    // Looked at for that state, with nothing said for it here, the same answer is the old one.
    expect(ask([onButton], "on").pending).toBe(true);
  });

  it("does not wait for an answer when another setting of the scope gives the value", () => {
    // The family has one template for every shape; the row of one shape says nothing itself.
    const perShape = menuMakerProvenance<string>({
      project: project({ families: { round: { template: { id: "tpl-every" } } } }),
      scope: { type: "family", id: "round" },
      path: ["template", "shapes", "circle"],
      members: [button("a.png", "round.symbol", "round", { template: got("tpl-every", { layer: "family", id: "round" }) })],
      resolved: (entry) => entry.template,
      stale: true,
      alsoHere: [["template", "id"]],
    });
    expect(perShape.local.kind).toBe("inherit");
    expect(perShape.pending).toBe(false);
    expect(perShape.value).toBe("tpl-every");
    expect(perShape.source).toEqual({ layer: "family", id: "round" });
  });

  it("says mixed when the buttons of the scope get different values", () => {
    const members = [
      button("a.png", "round.symbol", "round", { tint: got("#111111", { layer: "kind", id: "round.symbol" }) }),
      button("c.png", "round.text", "round", { tint: got("#222222", { layer: "kind", id: "round.text" }) }),
    ];
    const selection = menuMakerProvenance<string>({
      project: project(),
      scope: { type: "buttons", names: ["a.png", "c.png"] },
      path: ["tint"],
      members,
      resolved: (entry) => entry.tint,
    });
    expect(selection.mixed).toBe(true);
    expect(selection.value).toBeNull();
    expect(selection.source).toBeNull();
    // Several selected buttons have nothing stronger than themselves.
    expect(selection.overriddenBy).toEqual([]);

    const oneSetOneNot = menuMakerProvenance<string>({
      project: project({ buttons: { "a.png": { tint: "#111111" } } }),
      scope: { type: "buttons", names: ["a.png", "c.png"] },
      path: ["tint"],
      members,
      resolved: (entry) => entry.tint,
    });
    expect(oneSetOneNot.local).toEqual({ kind: "mixed" });
    expect(oneSetOneNot.mixed).toBe(true);
  });

  it("says what each button has while they differ, and the one value when they agree after all", () => {
    const members = [
      button("a.png", "round.symbol", "round", { templateHue: got(30, { layer: "kind", id: "round.symbol" }) }),
      button("c.png", "round.text", "round"),
    ];
    const ask = (menu: MenuMakerProject) =>
      menuMakerProvenance<number>({
        project: menu,
        scope: { type: "buttons", names: ["a.png", "c.png"] },
        path: ["template", "hue"],
        members,
        resolved: (entry) => entry.templateHue,
      });
    const differ = ask(project());
    expect(differ.mixed).toBe(true);
    expect(differ.each).toEqual([
      { name: "a.png", value: 30 },
      { name: "c.png", value: null },
    ]);
    expect(menuMakerFirstValue(differ)).toEqual({ name: "a.png", value: 30 });

    // One button says something itself: that counts at once, before the engine has answered.
    const own = ask(project({ buttons: { "c.png": { template: { hue: -90 } } } }));
    expect(own.local).toEqual({ kind: "mixed" });
    expect(own.each.map((entry) => entry.value)).toEqual([30, -90]);

    // Set at one button only, and the same as the other one inherits: one value, not two.
    const agree = ask(project({ buttons: { "c.png": { template: { hue: 30 } } } }));
    expect(agree.local).toEqual({ kind: "mixed" });
    expect(agree.mixed).toBe(false);
    expect(agree.value).toBe(30);
    expect(agree.each).toEqual([]);

    // No hue and a hue of 0 are the same thing; no hue and a hue of 30 are not.
    const zero = ask(project({ buttons: { "a.png": { template: { hue: 0 } } } }));
    expect(zero.mixed).toBe(true);
    expect(menuMakerWithDefault(zero, 0)).toMatchObject({ mixed: false, value: 0, each: [] });
    expect(menuMakerWithDefault(differ, 0)).toMatchObject({ mixed: true, value: null });
    expect(menuMakerWithDefault(differ, 0).each.map((entry) => entry.value)).toEqual([30, 0]);
  });

  it("finds the parts of a setting that differ, and changes one part of each button", () => {
    const outline = (color: string, width: number) => ({ color, width });
    const members = [button("a.png", "round.symbol", "round"), button("c.png", "round.text", "round")];
    const names = ["a.png", "c.png"];
    const menu = project({
      buttons: {
        "a.png": { label: { stroke: outline("#000000", 0.1) } },
        "c.png": { label: { stroke: outline("#000000", 0.3) } },
      },
    });
    const stroke = menuMakerProvenance({
      project: menu,
      scope: { type: "buttons", names },
      path: ["label", "stroke"],
      members,
      resolved: (entry) => entry.labelStroke,
    });
    expect(stroke.mixed).toBe(true);
    expect(menuMakerPart(stroke, (value) => value.color)).toEqual({ value: "#000000", mixed: false });
    expect(menuMakerPart(stroke, (value) => value.width)).toEqual({ value: null, mixed: true });
    // A button without an outline has no color either: that differs from one that has.
    expect(
      menuMakerPart({ ...stroke, each: [...stroke.each, { name: "d.png", value: null }] }, (value) => value.color),
    ).toEqual({ value: null, mixed: true });

    const changed = setMenuMakerSettingEach(
      menu,
      ["label", "stroke"],
      stroke.each.map(({ name, value }) => ({ name, value: { ...value, color: "#ff0000" } })),
    );
    expect(changed.buttons).toEqual({
      "a.png": { label: { stroke: outline("#ff0000", 0.1) } },
      "c.png": { label: { stroke: outline("#ff0000", 0.3) } },
    });
  });

  it("reads a setting for one state from that state's block and its buttons", () => {
    const menu = project({ global: { states: { disabled: { tint: "#777777" } } } });
    const members = [
      button("a.png", "round.symbol", "round", { tint: got("#ffffff") }),
      button("a_off.png", "round.symbol", "round", { tint: got("#777777", { layer: "global" }) }, "disabled"),
    ];
    const result = menuMakerProvenance<string>({
      project: menu,
      scope: { type: "global" },
      state: "disabled",
      path: ["tint"],
      members,
      resolved: (entry) => entry.tint,
    });
    expect(result.local).toEqual({ kind: "set", value: "#777777" });
    expect(result.members).toBe(1);
  });

  it("finds the strongest layer of the user's that gives a button anything", () => {
    const menu = project({ groups });
    const plain = button("a.png", "round.symbol", "round", { mode: got("compose", { layer: "catalog", level: "kind" }) });
    expect(menuMakerStrongestSource(plain, menu)).toBeNull();
    const changed = button("b.png", "round.symbol", "round", {
      tint: got("#111111", { layer: "global" }),
      labelText: got("Go", { layer: "group", id: "low", name: "Low" }),
      symbolScale: got(1.2, { layer: "kind", id: "round.symbol" }),
    });
    expect(menuMakerStrongestSource(changed, menu)).toEqual({ layer: "group", id: "low", name: "Low" });
  });

  it("treats the colors of a template as settings: written, counted and looked at for their source", () => {
    let layer = writeMenuMakerSetting({}, ["template", "tint"], "#3a7bff");
    layer = writeMenuMakerSetting(layer, ["template", "hue"], -40);
    layer = writeMenuMakerSetting(layer, ["template", "brightness"], MENU_MAKER_NONE);
    expect(layer).toEqual({ template: { tint: "#3a7bff", hue: -40, brightness: MENU_MAKER_NONE } });
    expect(countMenuMakerSettings(layer)).toBe(3);
    expect(readMenuMakerSetting(layer, ["template", "saturation"])).toBeUndefined();
    // Reset one by one, the layer says nothing again.
    layer = writeMenuMakerSetting(layer, ["template", "tint"], undefined);
    layer = writeMenuMakerSetting(layer, ["template", "hue"], undefined);
    expect(writeMenuMakerSetting(layer, ["template", "brightness"], undefined)).toEqual({});

    // A button whose only setting from the user is a color of its template counts as changed.
    const menu = project({ groups });
    for (const field of ["templateTint", "templateHue", "templateSaturation", "templateBrightness"] as const) {
      const value = field === "templateTint" ? got("#ff8000", { layer: "button" }) : got(0.2, { layer: "button" });
      const recolored = button("c.png", "round.symbol", "round", { [field]: value });
      expect(menuMakerStrongestSource(recolored, menu), field).toEqual({ layer: "button" });
    }
  });
});

describe("Menu FX at a scope", () => {
  const stroke = defaultMassFxEffect("stroke");
  const shadow = defaultMassFxEffect("dropShadow");
  const fx = (effects: MenuFxResolved["effects"]): MenuFxResolved => ({ ...NO_FX, effects });

  it("lists every effect the layer or a button names, each with where it comes from", () => {
    const menu = project({
      global: { menuFx: { template: { effects: { stroke } } } },
      kinds: { "round.symbol": { menuFx: { template: { effects: { dropShadow: shadow, stroke: MENU_MAKER_NONE } } } } },
    });
    const members = [
      button("a.png", "round.symbol", "round", {
        menuFxTemplate: fx([
          { slot: "stroke", ...got<MassFxEffect>(null, { layer: "kind", id: "round.symbol" }, true) },
          { slot: "dropShadow", ...got<MassFxEffect>(shadow, { layer: "kind", id: "round.symbol" }) },
        ]),
      }),
    ];
    const rows = menuFxRows({
      project: menu,
      scope: { type: "kind", id: "round.symbol" },
      target: "template",
      members,
    });
    expect(rows.map((row) => [row.slot, row.provenance.local.kind])).toEqual([
      ["stroke", "none"],
      ["dropShadow", "set"],
    ]);
    // The symbol's stack is its own: nothing of the template's shows there.
    expect(menuFxRows({ project: menu, scope: { type: "kind", id: "round.symbol" }, target: "symbol", members })).toEqual(
      [],
    );

    const atGlobal = menuFxRows({ project: menu, scope: { type: "global" }, target: "template", members });
    const globalStroke = atGlobal.find((row) => row.slot === "stroke");
    expect(globalStroke?.provenance.local.kind).toBe("set");
    expect(globalStroke?.provenance.overriddenBy).toEqual(["a.png"]);
    expect(atGlobal.find((row) => row.slot === "dropShadow")?.provenance.local.kind).toBe("inherit");
  });

  it("names the next free effect of a kind, and stops when the kind is full", () => {
    const menu = project({ global: { menuFx: { symbol: { effects: { stroke, "stroke#2": stroke } } } } });
    const rows = menuFxRows({ project: menu, scope: { type: "global" }, target: "symbol", members: [] });
    expect(rows.map((row) => row.instance)).toEqual([1, 2]);
    expect(nextMenuFxSlot(rows, "stroke")).toBe("stroke#3");
    expect(nextMenuFxSlot(rows, "dropShadow")).toBe("dropShadow");
    expect(nextMenuFxSlot(rows, "satin")).toBe("satin");
    const one = menuFxRows({
      project: project({ global: { menuFx: { symbol: { effects: { satin: defaultMassFxEffect("satin") } } } } }),
      scope: { type: "global" },
      target: "symbol",
      members: [],
    });
    expect(nextMenuFxSlot(one, "satin")).toBeNull();
  });

  it("makes a style of the effects the buttons end up with", () => {
    const menu = project({ global: { menuFx: { template: { effects: { stroke, dropShadow: MENU_MAKER_NONE } } } } });
    const rows = menuFxRows({ project: menu, scope: { type: "global" }, target: "template", members: [] });
    const style = menuFxStyleOfRows(rows, null, null);
    expect(style.effects.map((effect) => effect.type)).toEqual(["stroke"]);
    expect(style.blending).toBeDefined();
    expect(style.globalLight).toBeDefined();
  });
});

describe("Menu Maker symbols and groups", () => {
  it("reads a symbol reference", () => {
    expect(parseMenuMakerSymbolRef("preset")).toEqual({ kind: "preset" });
    expect(parseMenuMakerSymbolRef("phosphor:gear-six")).toEqual({
      kind: "bundled",
      id: "phosphor:gear-six",
      set: "phosphor",
      name: "gear-six",
    });
    expect(parseMenuMakerSymbolRef("user:abc")).toEqual({ kind: "user", asset: "abc" });
    expect(menuMakerSymbolWords("arrow-fat-left")).toBe("arrow fat left");
    expect(menuMakerSymbolWords("lorc/crossed-swords")).toBe("crossed swords");
  });

  it("puts a new group on top, moves it, changes its buttons and removes it", () => {
    const first = addMenuMakerGroup(project(), "One", ["a.png", "a.png", "b.png"]);
    expect(first.id).toBe("group-1");
    expect(first.project.groups[0].members).toEqual(["a.png", "b.png"]);
    const second = addMenuMakerGroup(first.project, "Two", []);
    expect(second.project.groups.map((group) => group.name)).toEqual(["Two", "One"]);

    const moved = moveMenuMakerGroup(second.project, second.id, 1);
    expect(moved.groups.map((group) => group.name)).toEqual(["One", "Two"]);
    expect(moveMenuMakerGroup(moved, second.id, 1)).toBe(moved);

    const more = setMenuMakerGroupMembers(moved, first.id, ["c.png", "a.png"], true);
    expect(more.groups[0].members).toEqual(["b.png", "c.png", "a.png"]);
    const fewer = setMenuMakerGroupMembers(more, first.id, ["b.png"], false);
    expect(fewer.groups[0].members).toEqual(["c.png", "a.png"]);

    const removed = removeMenuMakerGroup(fewer, first.id);
    expect(removed.groups.map((group) => group.id)).toEqual([second.id]);
    // A removed group's id is not given to the next one while another group has a later one.
    expect(addMenuMakerGroup(removed, "Three", []).id).not.toBe(second.id);
  });
});

describe("Menu Maker undo and redo", () => {
  const opened = project();
  const start = menuMakerHistoryReducer(EMPTY_MENU_MAKER_HISTORY, { type: "open", project: opened, saved: true });

  it("undoes and redoes a change", () => {
    expect(menuMakerHasUnsavedChanges(start)).toBe(false);
    const changed = { ...opened, name: "Changed" };
    const after = menuMakerHistoryReducer(start, { type: "set", project: changed });
    expect(after.present).toBe(changed);
    expect(menuMakerHasUnsavedChanges(after)).toBe(true);

    const undone = menuMakerHistoryReducer(after, { type: "undo" });
    expect(undone.present).toBe(opened);
    expect(menuMakerHasUnsavedChanges(undone)).toBe(false);
    const redone = menuMakerHistoryReducer(undone, { type: "redo" });
    expect(redone.present).toBe(changed);
    expect(menuMakerHistoryReducer(redone, { type: "redo" })).toBe(redone);
  });

  it("keeps one step for a slider that is dragged, until it settles", () => {
    let state = start;
    for (const scale of [1.1, 1.2, 1.3]) {
      state = menuMakerHistoryReducer(state, {
        type: "set",
        project: { ...opened, global: { symbol: { scale } } },
        key: "global:symbol.scale",
      });
    }
    expect(state.past).toHaveLength(1);
    state = menuMakerHistoryReducer(state, { type: "settle" });
    state = menuMakerHistoryReducer(state, {
      type: "set",
      project: { ...opened, global: { symbol: { scale: 2 } } },
      key: "global:symbol.scale",
    });
    expect(state.past).toHaveLength(2);
    expect(menuMakerHistoryReducer(state, { type: "undo" }).present?.global).toEqual({ symbol: { scale: 1.3 } });
  });

  it("forgets what could be redone after a new change, and keeps a limited number of steps", () => {
    let state = menuMakerHistoryReducer(start, { type: "set", project: { ...opened, name: "A" } });
    state = menuMakerHistoryReducer(state, { type: "undo" });
    state = menuMakerHistoryReducer(state, { type: "set", project: { ...opened, name: "B" } });
    expect(state.future).toEqual([]);
    for (let index = 0; index < MENU_MAKER_HISTORY_LIMIT + 20; index += 1) {
      state = menuMakerHistoryReducer(state, { type: "set", project: { ...opened, name: `N${index}` } });
    }
    expect(state.past).toHaveLength(MENU_MAKER_HISTORY_LIMIT);
  });

  it("is saved after a save and starts over when another project is opened", () => {
    const written = { ...opened, name: "A" };
    const changed = menuMakerHistoryReducer(start, { type: "set", project: written });
    const saved = menuMakerHistoryReducer(changed, { type: "saved", project: written });
    expect(menuMakerHasUnsavedChanges(saved)).toBe(false);
    expect(saved.present).toBe(written);
    // Undo after a save goes back to what was there before, which is then not what is saved.
    expect(menuMakerHasUnsavedChanges(menuMakerHistoryReducer(saved, { type: "undo" }))).toBe(true);

    const fresh = menuMakerHistoryReducer(saved, { type: "open", project: project({ id: "p2" }), saved: false });
    expect(fresh.past).toEqual([]);
    expect(menuMakerHasUnsavedChanges(fresh)).toBe(true);
  });

  it("keeps what was changed while the file was written, as unsaved", () => {
    const written = { ...opened, name: "A" };
    const later = { ...written, name: "B" };
    let state = menuMakerHistoryReducer(start, { type: "set", project: written });
    // The save of `written` is under way when the name changes again.
    state = menuMakerHistoryReducer(state, { type: "set", project: later });
    state = menuMakerHistoryReducer(state, { type: "saved", project: written });
    expect(state.present).toBe(later);
    expect(menuMakerHasUnsavedChanges(state)).toBe(true);
    // Back to what was saved: nothing is left to save.
    expect(menuMakerHasUnsavedChanges(menuMakerHistoryReducer(state, { type: "undo" }))).toBe(false);

    // Another menu was opened before the answer came: its changes were not the ones saved.
    const other = menuMakerHistoryReducer(state, { type: "open", project: project({ id: "p2" }), saved: false });
    expect(menuMakerHistoryReducer(other, { type: "saved", project: written })).toBe(other);
  });
});
