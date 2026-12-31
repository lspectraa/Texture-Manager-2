/**
 * @vitest-environment jsdom
 *
 * The colours of a layer style with the app's colour picker, for Mass FX and Icon FX alike.
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { act, useReducer, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  defaultMassFxEffect,
  defaultMassFxOptions,
  initialMassFxHistory,
  massFxHistoryReducer,
  type MassFxEffect,
  type MassFxEffectOf,
  type MassFxHistory,
  type MassFxRgb,
} from "../../../domain/massFx";
import { initAppI18n } from "../../../i18n";
import { reloadRecentColorsForTests } from "../../colorPicker/recentColors";
import { LayerStyleEditor } from "./LayerStyleEditor";

vi.mock("../../../services/tauriCustomPatterns", () => ({
  listCustomPatterns: async () => null,
}));

let root: Root;
let latest: MassFxHistory;

function Harness({ effects }: { effects: MassFxEffect[] }): ReactElement {
  const [history, dispatch] = useReducer(massFxHistoryReducer, undefined, () => {
    const options = defaultMassFxOptions();
    return initialMassFxHistory({ ...options, style: { ...options.style, effects } });
  });
  latest = history;
  return <LayerStyleEditor history={history} onHistory={dispatch} />;
}

async function show(...effects: MassFxEffect[]): Promise<void> {
  const container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  await act(async () => root.render(<Harness effects={effects} />));
}

const enabled = (kind: MassFxEffect["type"]): MassFxEffect => ({
  ...defaultMassFxEffect(kind),
  enabled: true,
});
const effectNow = <K extends MassFxEffect["type"]>(): MassFxEffectOf<K> =>
  latest.present.style.effects[0] as MassFxEffectOf<K>;
const triggers = (): HTMLButtonElement[] => [
  ...document.querySelectorAll<HTMLButtonElement>(".tm-fx-color .tm-cp-trigger"),
];
const title = (): string | null | undefined => document.querySelector(".tm-cp-title")?.textContent;
const buttonNamed = (name: string, scope: ParentNode = document): HTMLButtonElement[] =>
  [...scope.querySelectorAll<HTMLButtonElement>("button")].filter((node) =>
    [node.getAttribute("aria-label"), node.textContent?.trim()].includes(name),
  );

async function click(node: HTMLElement | null | undefined): Promise<void> {
  if (!node) throw new Error("nothing to click");
  await act(async () => node.click());
}
async function enterHex(text: string): Promise<void> {
  const field = document.querySelector<HTMLInputElement>(".tm-cp-hex-input");
  if (!field) throw new Error("no hex field");
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  await act(async () => {
    field.focus();
    setter?.call(field, text);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => {
    field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  });
}
const undo = (): Promise<void> => click(document.querySelector<HTMLElement>(".tm-fx-toolbar button"));

beforeEach(async () => {
  await initAppI18n("en");
  localStorage.clear();
  reloadRecentColorsForTests();
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
});

describe("the colours of the effects", () => {
  it.each<[MassFxEffect["type"], (color: MassFxRgb) => object, string]>([
    ["dropShadow", (color) => ({ color }), "Drop Shadow · Color"],
    ["innerShadow", (color) => ({ color }), "Inner Shadow · Color"],
    ["outerGlow", (color) => ({ color }), "Outer Glow · Color"],
    ["innerGlow", (color) => ({ color }), "Inner Glow · Color"],
    ["satin", (color) => ({ color }), "Satin · Color"],
    ["stroke", (color) => ({ color }), "Stroke · Color"],
    ["colorOverlay", (color) => ({ color }), "Color Overlay · Color"],
    ["bevelEmboss", (highlightColor) => ({ highlightColor }), "Bevel & Emboss · Highlight Color"],
  ])("%s are set in the picker of the app", async (kind, expected, name) => {
    const effect = enabled(kind);
    const glow = effect.type === "outerGlow" || effect.type === "innerGlow";
    await show(glow ? { ...effect, fill: "color" } : effect);
    expect(document.querySelector('input[type="color"]')).toBeNull();
    await click(triggers()[0]);
    expect(title()).toBe(name);
    // An effect has an opacity of its own, so its colour has none.
    expect(document.querySelector('.tm-cp [aria-label="Alpha"]')).toBeNull();
    await enterHex("#12ab9f");
    expect(effectNow()).toMatchObject(expected([0x12, 0xab, 0x9f]));
    expect(triggers()[0].getAttribute("aria-label")).toMatch(/, #12AB9F$/);
  });

  it("have one picker at a time, and it goes with the page of its effect", async () => {
    await show(enabled("bevelEmboss"), enabled("satin"));
    await click(triggers()[0]);
    await click(triggers()[1]);
    expect(document.querySelectorAll(".tm-cp")).toHaveLength(1);
    expect(title()).toBe("Bevel & Emboss · Shadow Color");
    await click(buttonNamed("Satin", document.querySelector(".tm-fx-rows")!)[0]);
    expect(document.querySelector(".tm-cp")).toBeNull();
  });

  it("are one undo step for each choice and one for a whole drag", async () => {
    await show({ ...defaultMassFxEffect("stroke"), enabled: true, color: [255, 0, 0] });
    await click(triggers()[0]);
    await enterHex("#00FF00");
    await enterHex("#0000FF");
    expect(latest.past).toHaveLength(2);

    const area = document.querySelector<HTMLElement>(".tm-cp-sv")!;
    area.getBoundingClientRect = () => new DOMRect(0, 0, 100, 100);
    for (const [name, x] of [["down", 100], ["move", 80], ["move", 60], ["move", 50], ["up", 50]] as const) {
      await act(async () => {
        area.dispatchEvent(
          new MouseEvent(`pointer${name}`, { bubbles: true, cancelable: true, clientX: x, clientY: 0 }),
        );
      });
    }
    expect(effectNow<"stroke">().color).toEqual([128, 128, 255]);
    expect(latest.past).toHaveLength(3);
    await undo();
    expect(effectNow<"stroke">().color).toEqual([0, 0, 255]);
    await undo();
    expect(effectNow<"stroke">().color).toEqual([0, 255, 0]);
  });
});

describe("the colour stops of a gradient", () => {
  const stopColors = (): MassFxRgb[] =>
    effectNow<"gradientOverlay">().fill.gradient.colorStops.map((stop) => stop.color);
  const expanded = (): number[] =>
    triggers().flatMap((node, index) => (node.getAttribute("aria-expanded") === "true" ? [index] : []));
  const markers = (): (string | null)[] =>
    [...document.querySelectorAll(".tm-cp-gradient-bar button")].map((node) =>
      node.getAttribute("aria-label"),
    );

  it("are edited one after the other in the same picker", async () => {
    await show(enabled("gradientOverlay"));
    await click(triggers()[0]);
    expect(title()).toBe("Gradient Overlay · Stop 1");
    expect(document.querySelector(".tm-cp-gradient-line")?.textContent).toBe("Color stop 1 of 20%");
    expect(markers()).toEqual(["Color stop 1, #000000, 0%", "Color stop 2, #FFFFFF, 100%"]);
    await enterHex("#FF0000");

    const picker = document.querySelector(".tm-cp");
    await click(document.querySelectorAll<HTMLElement>(".tm-cp-gradient-bar button")[1]);
    expect(expanded()).toEqual([1]);
    expect(document.querySelector(".tm-cp")).toBe(picker);
    expect(title()).toBe("Gradient Overlay · Stop 2");
    expect(document.querySelector<HTMLInputElement>(".tm-cp-hex-input")?.value).toBe("#FFFFFF");
    await enterHex("#00FF00");
    expect(stopColors()).toEqual([[255, 0, 0], [0, 255, 0]]);
  });

  it("keep their picker when another stop comes or goes, and close it when they go", async () => {
    await show(enabled("gradientOverlay"));
    await click(triggers()[1]);
    // The new stop goes in at 50 %, before the one that is open.
    await click(buttonNamed("Add stop")[0]);
    expect(expanded()).toEqual([2]);
    expect(title()).toBe("Gradient Overlay · Stop 3");
    await enterHex("#0000FF");
    expect(stopColors()[2]).toEqual([0, 0, 255]);

    const removes = (): HTMLButtonElement[] => buttonNamed("Remove").filter((node) => node.closest(".tm-fx-stop"));
    await click(removes()[1]);
    expect(expanded()).toEqual([1]);
    await click(buttonNamed("Add stop")[0]);
    await click(removes()[2]);
    expect(expanded()).toEqual([]);
    expect(document.querySelector(".tm-cp")).toBeNull();
  });

  it("close the picker when undo takes the stop away", async () => {
    await show(enabled("gradientOverlay"));
    await click(buttonNamed("Add stop")[0]);
    await click(triggers()[2]);
    await undo();
    expect(document.querySelector(".tm-cp")).toBeNull();
    await click(document.querySelectorAll<HTMLElement>(".tm-fx-toolbar button")[1]);
    expect(document.querySelector(".tm-cp")).toBeNull();
  });
});

describe("where the inspector opens", () => {
  it("is a row of its own below the row of its colour, lined up with it", async () => {
    // Three fields in a row of 800 px, 60 px high: the colour is the second one of the second row.
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
      this: HTMLElement,
    ) {
      const group = this.closest(".tm-fx-group-body");
      if (this === group) return new DOMRect(100, 0, 800, 400);
      const fields = [...(group?.children ?? [])].filter((node) => !node.matches(".tm-cp-dock"));
      const at = fields.indexOf(this);
      return at < 0 ? new DOMRect() : new DOMRect(100 + (at % 3) * 270, Math.floor(at / 3) * 70, 260, 60);
    });
    await show({ ...defaultMassFxEffect("bevelEmboss"), enabled: true });
    const place = (): { row: string; left: string } => {
      const dock = document.querySelector<HTMLElement>(".tm-cp-dock")!;
      return { row: dock.style.gridRow, left: dock.style.getPropertyValue("--cp-left") };
    };
    const fieldsOf = (node: Element): Element[] =>
      [...node.closest(".tm-fx-group-body")!.children].filter((item) => !item.matches(".tm-cp-dock"));
    for (const trigger of triggers()) {
      const field = trigger.closest(".tm-fx-color")!;
      const at = fieldsOf(field).indexOf(field);
      await click(trigger);
      expect(place()).toEqual({
        row: String(Math.floor(at / 3) + 2),
        // 440 px wide: from the third column on it has to move left to fit.
        left: `${Math.min((at % 3) * 270, 360)}px`,
      });
      await click(trigger);
    }
    vi.restoreAllMocks();
  });
});
