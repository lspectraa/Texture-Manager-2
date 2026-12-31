/**
 * @vitest-environment jsdom
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ParticleConfig } from "../../domain/particleConfig";
import { initAppI18n } from "../../i18n";
import { reloadRecentColorsForTests } from "../colorPicker/recentColors";
import { ParticleEditorToolPanel } from "./ParticleEditorToolPanel";
import { button, click, stubBrowser } from "./iconEditorTestHarness";

const preview = vi.hoisted(() => ({ config: null as unknown }));
vi.mock("./particleEditor/ParticlePreviewCanvas", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  ParticlePreviewCanvas: (props: { config: unknown }) => {
    preview.config = props.config;
    return null;
  },
}));

let root: Root;
const config = (): ParticleConfig => preview.config as ParticleConfig;
const trigger = (label: string): HTMLButtonElement => {
  const found = [...document.querySelectorAll<HTMLButtonElement>(".tm-pe-color .tm-cp-trigger")].find(
    (node) => node.getAttribute("aria-label")?.startsWith(`${label}, `),
  );
  if (!found) throw new Error(`missing ${label}`);
  return found;
};
async function enter(name: string, text: string): Promise<void> {
  const field = document.querySelector<HTMLInputElement>(`.tm-cp input[aria-label="${name}"]`)!;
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
async function press(node: HTMLElement): Promise<void> {
  await act(async () => node.click());
}

beforeEach(async () => {
  await initAppI18n("en");
  localStorage.clear();
  reloadRecentColorsForTests();
  stubBrowser();
  const container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  await act(async () => root.render(<ParticleEditorToolPanel />));
  await click("Look");
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("the colours of a particle", () => {
  it("have their opacity in the picker and no row of their own for it", async () => {
    await click("Show color variance");
    expect(document.querySelectorAll(".tm-pe-color")).toHaveLength(4);
    expect(document.querySelectorAll(".tm-pe-color input")).toHaveLength(0);
    const titles = ["Start color", "Finish color", "Start color variance", "Finish color variance"];
    for (const title of titles) {
      await press(trigger(title));
      expect(document.querySelector(".tm-cp-title")?.textContent).toBe(title);
      expect(document.querySelectorAll('.tm-cp [aria-label="Alpha"]')).toHaveLength(3);
    }
  });

  it("change the opacity without the colour, and the colour without the opacity", async () => {
    const before = config();
    await press(trigger("Start color"));
    await enter("Alpha", "0.25");
    expect(config()).toEqual({ ...before, startColorAlpha: 0.25 });
    expect(trigger("Start color").getAttribute("aria-label")).toMatch(/, alpha 0\.25$/);
    await enter("Hex color", "#3366cc");
    expect(config()).toEqual({
      ...before,
      startColorRed: 0x33 / 255,
      startColorGreen: 0x66 / 255,
      startColorBlue: 0xcc / 255,
      startColorAlpha: 0.25,
    });
  });

  it("undo one change at a time", async () => {
    const before = config();
    await press(trigger("Finish color"));
    await enter("Hex color", "#3366cc");
    await enter("Alpha", "0.5");
    await press(trigger("Finish color"));
    await press(button("Undo"));
    expect(config().finishColorAlpha).toBe(before.finishColorAlpha);
    expect(config().finishColorBlue).toBe(0xcc / 255);
    await press(button("Undo"));
    expect(config()).toEqual(before);
  });
});
