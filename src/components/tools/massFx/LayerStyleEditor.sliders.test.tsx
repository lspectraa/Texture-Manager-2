/**
 * @vitest-environment jsdom
 *
 * The sliders of the layer style, in both tools: a double-click goes back to the default, and
 * Icon FX has smaller limits and buttons for one step.
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { act, useReducer, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  MASS_FX_EFFECT_ORDER,
  defaultMassFxEffect,
  defaultMassFxOptions,
  initialMassFxHistory,
  massFxContourPoints,
  massFxHistoryReducer,
  type FxTool,
  type MassFxContour,
  type MassFxEffect,
  type MassFxHistory,
  type MassFxStyle,
} from "../../../domain/massFx";
import { initAppI18n } from "../../../i18n";
import { LayerStyleEditor } from "./LayerStyleEditor";

vi.mock("../../../services/tauriCustomPatterns", () => ({
  listCustomPatterns: async () => null,
}));

let root: Root;
let latest: MassFxHistory;

function Harness({ tool, start }: { tool: FxTool; start: MassFxStyle }): ReactElement {
  const [history, dispatch] = useReducer(massFxHistoryReducer, undefined, () =>
    initialMassFxHistory({ ...defaultMassFxOptions(), style: start }),
  );
  latest = history;
  return <LayerStyleEditor history={history} onHistory={dispatch} tool={tool} />;
}

async function show(tool: FxTool, effects: MassFxEffect[]): Promise<void> {
  const container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  const style = { ...defaultMassFxOptions().style, effects };
  await act(async () => root.render(<Harness key={Math.random()} tool={tool} start={style} />));
}

async function leave(): Promise<void> {
  await act(async () => root.unmount());
  document.body.replaceChildren();
}

const linear: MassFxContour = {
  preset: "custom",
  points: massFxContourPoints({ preset: "linear", points: [] }).map((point) => ({ ...point })),
};

/** Effects at their defaults, each with its optional controls switched on so that they show. */
const PAGES: [name: string, effect: MassFxEffect][] = MASS_FX_EFFECT_ORDER.flatMap(
  (kind): [string, MassFxEffect][] => {
    const effect: MassFxEffect = { ...defaultMassFxEffect(kind), enabled: true };
    switch (effect.type) {
      case "bevelEmboss":
        return [
          ["bevel", { ...effect, contourEnabled: true, contour: linear, textureEnabled: true }],
          ["bevel with a light of its own", { ...effect, useGlobalLight: false }],
        ];
      case "stroke":
        return [
          ["stroke with a gradient", { ...effect, fillType: "gradient" }],
          ["stroke with a pattern", { ...effect, fillType: "pattern" }],
        ];
      case "outerGlow":
      case "innerGlow":
        return [[kind, { ...effect, fill: "gradient", contour: linear }]];
      case "dropShadow":
      case "innerShadow":
        return [
          [kind, { ...effect, contour: linear }],
          [`${kind} with a light of its own`, { ...effect, useGlobalLight: false }],
        ];
      default:
        return [[kind, effect]];
    }
  },
);

type SliderRow = {
  name: string;
  unit: string;
  range: HTMLInputElement;
  number: HTMLInputElement;
  buttons: HTMLButtonElement[];
};

const sliders = (): SliderRow[] =>
  [...document.querySelectorAll<HTMLElement>(".tm-fx-editor .tm-fx-sld")].map((row) => ({
    name: row.querySelector(".tm-sld-lab")?.textContent ?? "",
    unit: row.querySelector(".tm-fx-unit")?.textContent ?? "",
    range: row.querySelector<HTMLInputElement>('input[type="range"]')!,
    number: row.querySelector<HTMLInputElement>('input[type="number"]')!,
    buttons: [...row.querySelectorAll<HTMLButtonElement>("button")],
  }));

const slider = (name: string): SliderRow => {
  const found = sliders().find((row) => row.name === name);
  if (!found) throw new Error(`missing slider ${name}`);
  return found;
};

async function setValue(input: HTMLInputElement, value: string): Promise<void> {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  await act(async () => {
    setter?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function doubleClick(target: HTMLElement): Promise<void> {
  await act(async () => {
    target.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
  });
}

async function press(target: HTMLButtonElement): Promise<void> {
  await act(async () => target.click());
}

const styleNow = (): MassFxStyle => latest.present.style;

beforeEach(async () => {
  await initAppI18n("en");
});

afterEach(leave);

describe.each<FxTool>(["massFx", "iconFx"])("the sliders of %s", (tool) => {
  it("all go back to their default on a double-click", async () => {
    let moved = 0;
    for (const [page, effect] of [...PAGES, ["blending options", null] as const]) {
      await show(tool, effect ? [effect] : []);
      const start = structuredClone(styleNow());
      for (let index = 0; index < sliders().length; index += 1) {
        const { name, range } = sliders()[index];
        if (range.disabled) {
          continue;
        }
        const far = range.value === range.max ? range.min : range.max;
        await setValue(range, far);
        expect(styleNow(), `${page}: ${name} did not move`).not.toEqual(start);
        await doubleClick(sliders()[index].range);
        expect(styleNow(), `${page}: ${name}`).toEqual(start);
        moved += 1;
      }
      await leave();
    }
    expect(moved).toBeGreaterThan(80);
  });

  it("go back on a double-tap, but not when the second tap is a drag", async () => {
    await show(tool, [{ ...defaultMassFxEffect("stroke"), size: 17 }]);
    // `clientX` and `timeStamp` are what a tap is told from a drag by.
    const pointer = (type: string, x: number, at: number): void => {
      const event = new MouseEvent(type, { bubbles: true, clientX: x, clientY: 5 });
      Object.defineProperty(event, "timeStamp", { value: at });
      slider("Size").range.dispatchEvent(event);
    };
    const size = (): number => (styleNow().effects[0] as { size: number }).size;
    await act(async () => {
      pointer("pointerdown", 20, 100);
      pointer("pointerup", 20, 140);
      pointer("pointerdown", 20, 200);
      pointer("pointermove", 80, 230);
      pointer("pointerup", 80, 260);
    });
    expect(size()).toBe(17);
    await act(async () => {
      pointer("pointerdown", 20, 1000);
      pointer("pointerup", 20, 1040);
      pointer("pointerdown", 21, 1200);
      pointer("pointerup", 21, 1240);
    });
    expect(size()).toBe(defaultMassFxEffect("stroke").size);
  });

  it("can be undone after they went back", async () => {
    await show(tool, [{ ...defaultMassFxEffect("stroke"), size: 17 }]);
    await doubleClick(slider("Size").range);
    expect(styleNow().effects[0]).toMatchObject({ size: defaultMassFxEffect("stroke").size });
    const undo = [...document.querySelectorAll<HTMLButtonElement>(".tm-fx-toolbar button")][0];
    await press(undo);
    expect(styleNow().effects[0]).toMatchObject({ size: 17 });
  });
});

describe("the global light", () => {
  it("goes back to its own default, not to the angle of the effect", async () => {
    const shadow = { ...defaultMassFxEffect("dropShadow"), angle: 12, useGlobalLight: true };
    await show("massFx", [shadow]);
    const start = structuredClone(styleNow());
    await setValue(slider("Angle").range, "-90");
    expect(styleNow().globalLight.angle).toBe(-90);
    await doubleClick(slider("Angle").range);
    expect(styleNow()).toEqual(start);
  });
});

describe("Icon FX limits and step buttons", () => {
  it("ends every slider in pixels at 50 and leaves the other units alone", async () => {
    let inPixels = 0;
    for (const [page, effect] of PAGES) {
      await show("massFx", [effect]);
      const before = sliders().map(({ name, unit, range, number }) => ({
        name,
        unit,
        min: Number(number.min),
        max: Number(number.max),
        end: Number(range.max),
      }));
      await leave();
      await show("iconFx", [effect]);
      const rows = sliders();
      expect(rows.map(({ name }) => name)).toEqual(before.map(({ name }) => name));
      rows.forEach(({ name, unit, range, number }, index) => {
        const was = before[index];
        const where = `${page}: ${name}`;
        if (unit !== "px") {
          expect([number.min, number.max, range.max].map(Number), where).toEqual([
            was.min,
            was.max,
            was.end,
          ]);
          return;
        }
        inPixels += 1;
        expect(Number(number.max), where).toBe(Math.min(50, was.max));
        expect(Number(range.max), where).toBe(Math.min(50, was.max));
        expect(Number(number.min), where).toBe(Math.max(-50, was.min));
      });
      await leave();
    }
    // Sizes, distances, pattern offsets and Soften, whose limit of 16 px stays.
    expect(inPixels).toBeGreaterThan(15);
  });

  it("keeps Photoshop's limits in Mass FX, without step buttons", async () => {
    await show("massFx", [defaultMassFxEffect("dropShadow")]);
    expect(slider("Size").number.max).toBe("250");
    expect(slider("Distance").number.max).toBe("2000");
    expect(slider("Distance").range.max).toBe("250");
    expect(sliders().flatMap(({ buttons }) => buttons)).toEqual([]);
  });

  it("has a button for one step down and one step up at every slider", async () => {
    for (const [page, effect] of PAGES) {
      await show("iconFx", [effect]);
      for (let index = 0; index < sliders().length; index += 1) {
        const { name, number, range } = sliders()[index];
        const where = `${page}: ${name}`;
        const labels = sliders()[index].buttons.map((node) => node.getAttribute("aria-label"));
        expect(labels, where).toEqual([`Decrease ${name} by 1`, `Increase ${name} by 1`]);
        if (range.disabled) {
          expect(sliders()[index].buttons.every((node) => node.disabled), where).toBe(true);
          continue;
        }
        const value = (): number => Number(sliders()[index].number.value);
        const start = value();
        const [min, max] = [Number(number.min), Number(number.max)];
        if (start < max) {
          await press(sliders()[index].buttons[1]);
          expect(value(), where).toBe(start + 1);
          await press(sliders()[index].buttons[0]);
          expect(value(), where).toBe(start);
        }
        if (start > min) {
          await press(sliders()[index].buttons[0]);
          expect(value(), where).toBe(start - 1);
        }
      }
      await leave();
    }
  });

  it("stops at both ends", async () => {
    await show("iconFx", [{ ...defaultMassFxEffect("stroke"), size: 49 }]);
    const size = (): number => (styleNow().effects[0] as { size: number }).size;
    const states = (): boolean[] => slider("Size").buttons.map((node) => node.disabled);
    await press(slider("Size").buttons[1]);
    expect([size(), ...states()]).toEqual([50, false, true]);
    await press(slider("Size").buttons[1]);
    expect(size()).toBe(50);
    // Typing past the end stops there as well.
    await setValue(slider("Size").number, "80");
    expect(size()).toBe(50);
    await setValue(slider("Size").range, "2");
    await press(slider("Size").buttons[0]);
    expect([size(), ...states()]).toEqual([1, true, false]);
    await press(slider("Size").buttons[0]);
    expect(size()).toBe(1);
  });

  it("makes every step one step to undo", async () => {
    await show("iconFx", [{ ...defaultMassFxEffect("stroke"), size: 10 }]);
    for (let step = 0; step < 3; step += 1) {
      const up = slider("Size").buttons[1];
      await act(async () => {
        // A press of a mouse button: it is let go of before the click.
        up.dispatchEvent(new MouseEvent("pointerup", { bubbles: true }));
        up.click();
      });
    }
    expect(latest.present.style.effects[0]).toMatchObject({ size: 13 });
    expect(latest.past).toHaveLength(3);
  });
});
