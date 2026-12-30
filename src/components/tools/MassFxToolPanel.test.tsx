/**
 * @vitest-environment jsdom
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { act, useReducer, useState, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  initialMassFxHistory,
  massFxHistoryReducer,
  type MassFxHistory,
} from "../../domain/massFx";
import { initAppI18n } from "../../i18n";
import { ToolRailSlotContext } from "./chrome/ToolRailSlot";
import { MassFxToolPanel } from "./MassFxToolPanel";

let root: Root | null = null;
let container: HTMLDivElement | null = null;
let latest: MassFxHistory = initialMassFxHistory();

function Harness(): ReactElement {
  const [history, dispatch] = useReducer(massFxHistoryReducer, undefined, () =>
    initialMassFxHistory(),
  );
  const [inputDir, setInputDir] = useState("");
  const [outputDir, setOutputDir] = useState("");
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  latest = history;
  return (
    <ToolRailSlotContext.Provider value={slot}>
      <MassFxToolPanel
        inputDir={inputDir}
        outputDir={outputDir}
        history={history}
        onInputDirChange={setInputDir}
        onOutputDirChange={setOutputDir}
        onHistory={dispatch}
        pickFolder={async () => undefined}
      />
      <div data-testid="rail" ref={setSlot} />
    </ToolRailSlotContext.Provider>
  );
}

const list = (): HTMLElement => {
  const node = document.querySelector<HTMLElement>(".tm-fx-list");
  if (!node) throw new Error("missing effect list");
  return node;
};

const rowNames = (): string[] =>
  [...list().querySelectorAll(".tm-fx-row-name")].map((node) => node.textContent ?? "");

function row(name: string): HTMLElement {
  const found = [...list().querySelectorAll<HTMLElement>(".tm-fx-row")].find(
    (node) => node.querySelector(".tm-fx-row-name")?.textContent === name,
  );
  if (!found) throw new Error(`missing row ${name}`);
  return found;
}

function button(label: string, scope: ParentNode = document): HTMLButtonElement {
  const found = [...scope.querySelectorAll<HTMLButtonElement>("button")].find(
    (node) => node.textContent?.trim() === label || node.getAttribute("aria-label") === label,
  );
  if (!found) throw new Error(`missing button ${label}`);
  return found;
}

/** The number field of the value row called `label` on the open page. */
function numberField(label: string): HTMLInputElement {
  const caption = [...document.querySelectorAll<HTMLLabelElement>(".tm-fx-editor label.tm-sld-lab")].find(
    (node) => node.textContent === label,
  );
  const input = caption ? document.getElementById(caption.htmlFor) : null;
  if (!(input instanceof HTMLInputElement)) throw new Error(`missing field ${label}`);
  return input;
}

async function click(node: HTMLElement): Promise<void> {
  await act(async () => {
    node.click();
  });
}

async function type(input: HTMLInputElement, value: string): Promise<void> {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  await act(async () => {
    setter?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

const editorTitle = (): string => document.querySelector(".tm-fx-editor-head h4")?.textContent ?? "";

const statValue = (label: string): string | null => {
  const cell = [...document.querySelectorAll(".tm-stat")].find(
    (node) => node.querySelector(".tm-stat-k")?.textContent === label,
  );
  return cell?.querySelector(".tm-stat-v")?.textContent ?? null;
};

beforeEach(async () => {
  await initAppI18n("en");
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root?.render(<Harness />);
  });
});

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  root = null;
  container?.remove();
  container = null;
});

describe("Mass FX panel", () => {
  it("lists Blending Options and the ten effects in Photoshop's order", () => {
    expect(rowNames()).toEqual([
      "Blending Options",
      "Bevel & Emboss",
      "Stroke",
      "Inner Shadow",
      "Inner Glow",
      "Satin",
      "Color Overlay",
      "Gradient Overlay",
      "Pattern Overlay",
      "Outer Glow",
      "Drop Shadow",
    ]);
    expect(editorTitle()).toBe("Blending Options");
    expect(statValue("Effects on")).toBe("0");
  });

  it("switches an effect on with Photoshop's defaults and opens its page", async () => {
    await click(row("Drop Shadow").querySelector("input")!);
    expect(editorTitle()).toBe("Drop Shadow");
    expect(statValue("Effects on")).toBe("1");
    expect(numberField("Opacity").value).toBe("35");
    expect(numberField("Distance").value).toBe("3");
    expect(numberField("Spread").value).toBe("0");
    expect(numberField("Size").value).toBe("7");
    // Use Global Light is on, so the angle shown is the global one.
    expect(numberField("Angle").value).toBe("90");
    expect(latest.present.style.effects).toHaveLength(1);
    expect(latest.present.style.effects[0]).toMatchObject({ type: "dropShadow", enabled: true });

    // Only the effects Photoshop lets you use several times get a "+".
    await click(row("Outer Glow").querySelector("input")!);
    expect(row("Drop Shadow").querySelector(".tm-fx-row-add")).not.toBeNull();
    expect(row("Outer Glow").querySelector(".tm-fx-row-add")).toBeNull();
  });

  it("adds, numbers, reorders and deletes several strokes", async () => {
    await click(row("Stroke").querySelector(".tm-fx-row-name")!);
    expect(editorTitle()).toBe("Stroke");
    await type(numberField("Size"), "9");

    await click(button("Add another Stroke"));
    expect(rowNames().filter((name) => name.startsWith("Stroke"))).toEqual(["Stroke 1", "Stroke 2"]);
    expect(editorTitle()).toBe("Stroke 2");
    expect(numberField("Size").value).toBe("3");

    await click(button("Move the selected effect up"));
    expect(editorTitle()).toBe("Stroke 1");
    expect(numberField("Size").value).toBe("3");
    expect(
      latest.present.style.effects.map((effect) => (effect.type === "stroke" ? effect.size : -1)),
    ).toEqual([3, 9]);
    expect(button("Move the selected effect up").disabled).toBe(true);

    await click(button("Delete the selected effect"));
    expect(rowNames()).toContain("Stroke");
    expect(rowNames()).not.toContain("Stroke 2");
    expect(editorTitle()).toBe("Blending Options");
    expect(latest.present.style.effects).toHaveLength(1);
  });

  it("keeps the settings of an effect that is switched off", async () => {
    await click(row("Outer Glow").querySelector("input")!);
    await type(numberField("Size"), "40");
    const tick = row("Outer Glow").querySelector("input")!;
    await click(tick);
    expect(row("Outer Glow").classList.contains("is-off")).toBe(true);
    expect(statValue("Effects on")).toBe("0");
    expect(latest.present.style.effects[0]).toMatchObject({ enabled: false, size: 40 });
    await click(row("Outer Glow").querySelector("input")!);
    expect(numberField("Size").value).toBe("40");
  });

  it("undoes and redoes with the buttons and with Ctrl+Z", async () => {
    expect(button("Undo").disabled).toBe(true);
    await click(row("Satin").querySelector("input")!);
    await type(numberField("Distance"), "2");
    await type(numberField("Distance"), "25");
    // Typing in one field is one step.
    expect(latest.past).toHaveLength(2);

    await click(button("Undo"));
    expect(numberField("Distance").value).toBe("11");
    await click(button("Redo"));
    expect(numberField("Distance").value).toBe("25");

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "z", ctrlKey: true }));
    });
    expect(numberField("Distance").value).toBe("11");
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Z", ctrlKey: true, shiftKey: true }));
    });
    expect(numberField("Distance").value).toBe("25");

    await click(button("Reset style"));
    expect(latest.present.style.effects).toEqual([]);
    expect(editorTitle()).toBe("Blending Options");
    await click(button("Undo"));
    expect(latest.present.style.effects).toHaveLength(1);
  });

  it("resets one effect to Photoshop's defaults", async () => {
    await click(row("Inner Shadow").querySelector("input")!);
    await type(numberField("Choke"), "60");
    await click(button("Reset to Default"));
    expect(numberField("Choke").value).toBe("0");
    expect(latest.present.style.effects[0]).toMatchObject({ type: "innerShadow", spread: 0 });
  });

  it("edits the blending options, the global light and the pack options", async () => {
    await type(numberField("Fill Opacity"), "0");
    expect(latest.present.style.blending.fillOpacity).toBe(0);
    await type(numberField("Altitude"), "45");
    expect(latest.present.style.globalLight).toEqual({ angle: 90, altitude: 45 });

    const scale = [...document.querySelectorAll("label")].find((node) =>
      node.textContent?.includes("Scale sizes with the sheet quality"),
    );
    await click(scale!.querySelector("input")!);
    expect(latest.present.scaleWithQuality).toBe(false);
    await click(button("On"));
    expect(latest.present.pixelArt).toBe("on");
  });

  it("has a toggle for each of the four sprite types, with only Primary on", async () => {
    const toggles = (): [string, boolean][] =>
      [...document.querySelectorAll<HTMLElement>(".tm-fx-sprites .tm-chk")].map((node) => [
        node.querySelector(".tm-chk-lab")?.textContent ?? "",
        node.querySelector("input")!.checked,
      ]);
    const toggle = (name: string): HTMLInputElement => {
      const label = [...document.querySelectorAll<HTMLElement>(".tm-fx-sprites .tm-chk")].find(
        (node) => node.querySelector(".tm-chk-lab")?.textContent === name,
      );
      return label!.querySelector("input")!;
    };
    expect(toggles()).toEqual([
      ["Primary", true],
      ["Secondary", false],
      ["Extra", false],
      ["Glow", false],
    ]);
    // The option the toggles take the place of is gone.
    expect(document.body.textContent).not.toContain("Leave glow frames");

    await click(toggle("Secondary"));
    await click(toggle("Extra"));
    await click(toggle("Glow"));
    expect(latest.present.spriteTypes).toEqual({
      primary: true,
      secondary: true,
      extra: true,
      glow: true,
    });
    await click(button("Undo"));
    expect(toggle("Glow").checked).toBe(false);

    const note = (): string | undefined =>
      document.querySelector(".tm-fx-sprites-none")?.textContent ?? undefined;
    for (const name of ["Primary", "Secondary"]) await click(toggle(name));
    expect(note()).toBeUndefined();
    await click(toggle("Extra"));
    expect(note()).toBe("Every sprite type is off, so no effects are applied.");
  });

  it("shows the preview in the rail and asks for an input folder first", () => {
    const rail = document.querySelector('[data-testid="rail"]')!;
    expect(rail.querySelector(".tm-fx-preview-sec h3")?.textContent).toBe("Preview");
    expect(rail.querySelector(".tm-fx-preview-status")?.textContent).toBe(
      "Choose an input folder to see its icons here.",
    );
    expect(button("Reload", rail).disabled).toBe(true);
  });
});
