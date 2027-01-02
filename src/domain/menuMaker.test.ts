import { describe, expect, it } from "vitest";
import { MASS_FX_EFFECT_ORDER, maxMassFxInstances } from "./massFx";
import {
  MENU_MAKER_NONE,
  countMenuFxChanges,
  isMenuMakerNone,
  menuFxSlot,
  parseMenuFxSlot,
  savedStylesNamed,
  type MenuFxSavedStyle,
} from "./menuMaker";

describe("Menu FX slots", () => {
  it("names the first effect of a kind by its kind and the others with a number", () => {
    expect(menuFxSlot("stroke")).toBe("stroke");
    expect(menuFxSlot("stroke", 1)).toBe("stroke");
    expect(menuFxSlot("stroke", 2)).toBe("stroke#2");
    expect(menuFxSlot("dropShadow", 10)).toBe("dropShadow#10");
  });

  it("reads back every name it writes, for every kind and every row a kind holds", () => {
    for (const kind of MASS_FX_EFFECT_ORDER) {
      for (let instance = 1; instance <= maxMassFxInstances(kind); instance += 1) {
        expect(parseMenuFxSlot(menuFxSlot(kind, instance), MASS_FX_EFFECT_ORDER)).toEqual({
          kind,
          instance,
        });
      }
    }
  });

  it("refuses what the engine refuses", () => {
    // One effect has one name, a kind holds as many rows as the effects dialog, and a name the
    // app does not have is not an effect.
    for (const wrong of [
      "stroke#1",
      "stroke#0",
      "stroke#11",
      "outerGlow#2",
      "satin#2",
      "Stroke",
      "glow",
      "stroke#",
      "stroke#x",
      "stroke#2#3",
      "",
    ]) {
      expect(parseMenuFxSlot(wrong, MASS_FX_EFFECT_ORDER), wrong).toBeNull();
    }
  });
});

describe("settings", () => {
  it("tells none from a value and from nothing", () => {
    expect(isMenuMakerNone(MENU_MAKER_NONE)).toBe(true);
    expect(isMenuMakerNone({ none: true })).toBe(true);
    for (const value of [undefined, null, "#FFFFFF", 1, { none: false }, { none: true, x: 1 }, {}]) {
      expect(isMenuMakerNone(value)).toBe(false);
    }
  });

  it("counts what a layer says about a stack, effects set to none included", () => {
    expect(countMenuFxChanges(undefined)).toBe(0);
    expect(countMenuFxChanges({})).toBe(0);
    expect(
      countMenuFxChanges({
        blending: MENU_MAKER_NONE,
        effects: { stroke: MENU_MAKER_NONE, dropShadow: MENU_MAKER_NONE },
      }),
    ).toBe(3);
  });
});

describe("saved styles of one name", () => {
  const named = (id: string, name: string): MenuFxSavedStyle =>
    ({ id, name }) as MenuFxSavedStyle;

  it("are found whatever their capitals and the spaces around them", () => {
    const styles = [named("a", "Gold Bevel"), named("b", "gold bevel"), named("c", "Gold"), named("d", "\u00c9clat")];
    expect(savedStylesNamed(styles, "  GOLD bevel ").map(({ id }) => id)).toEqual(["a", "b"]);
    expect(savedStylesNamed(styles, "E\u0301clat").map(({ id }) => id)).toEqual(["d"]);
    expect(savedStylesNamed(styles, "Bevel")).toEqual([]);
  });
});
