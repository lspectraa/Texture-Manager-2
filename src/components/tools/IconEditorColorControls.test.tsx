/**
 * @vitest-environment jsdom
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { act, useState, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { initAppI18n } from "../../i18n";
import { resetMobileHistoryForTests } from "../../utils/mobileHistory";
import { recentColors, reloadRecentColorsForTests } from "../colorPicker/recentColors";
import { MobileSheet } from "../mobile/MobileSheet";
import { IconEditorColorControls, type TintTarget } from "./IconEditorColorControls";

let root: Root;
let tints: Record<TintTarget, string>;
let sheetOpen = true;

function Colors(): ReactElement {
  const [state, setState] = useState<Record<TintTarget, string>>({
    primary: "#FFFFFF",
    secondary: "#FFFFFF",
    glow: "#FFFFFF",
  });
  const [target, setTarget] = useState<TintTarget>("primary");
  tints = state;
  return (
    <IconEditorColorControls
      tints={state}
      target={target}
      onTarget={setTarget}
      onTint={(entry, color) => setState((previous) => ({ ...previous, [entry]: color }))}
    />
  );
}
function InSheet(): ReactElement {
  const [open, setOpen] = useState(true);
  sheetOpen = open;
  return (
    <MobileSheet open={open} title="Colors" onClose={() => setOpen(false)}>
      <Colors />
    </MobileSheet>
  );
}

const named = (name: string): HTMLButtonElement => {
  const found = [...document.querySelectorAll<HTMLButtonElement>("button")].find((node) =>
    [node.getAttribute("aria-label"), node.textContent?.trim()].includes(name),
  );
  if (!found) throw new Error(`missing ${name}`);
  return found;
};
const active = (): string[] =>
  [...document.querySelectorAll(".tm-icon-editor-swatch.active")].map(
    (node) => node.getAttribute("aria-label") ?? "",
  );
async function press(name: string): Promise<void> {
  await act(async () => named(name).click());
}
async function enterHex(text: string): Promise<void> {
  const field = document.querySelector<HTMLInputElement>(".tm-cp-hex-input")!;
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
async function show(content: ReactElement): Promise<void> {
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root.render(content));
}

beforeEach(async () => {
  await initAppI18n("en");
  localStorage.clear();
  reloadRecentColorsForTests();
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  window.history.replaceState(null, "", "/");
  resetMobileHistoryForTests();
});

describe("the Custom colour of the Colors panel", () => {
  it("comes after the 41 colours of the palette and changes nothing by opening", async () => {
    await show(<Colors />);
    const tiles = [...document.querySelectorAll(".tm-icon-editor-palette > button")];
    expect(tiles).toHaveLength(42);
    expect(tiles[41]).toBe(named("Custom color"));
    await press("Custom color");
    expect(document.querySelector(".tm-cp-title")?.textContent).toBe("Primary · Custom color");
    expect(document.querySelector(".tm-cp")?.classList.contains("is-compact")).toBe(true);
    expect(tints).toEqual({ primary: "#FFFFFF", secondary: "#FFFFFF", glow: "#FFFFFF" });
  });

  it("tints the target that is chosen, and follows it to another one", async () => {
    await show(<Colors />);
    await press("Custom color");
    await enterHex("#b44cff");
    expect(tints).toEqual({ primary: "#B44CFF", secondary: "#FFFFFF", glow: "#FFFFFF" });
    expect(active()).toEqual([]);
    expect(named("Custom color").classList.contains("is-custom")).toBe(true);

    await press("Glow");
    expect(document.querySelector(".tm-cp-title")?.textContent).toBe("Glow · Custom color");
    expect(document.querySelector<HTMLInputElement>(".tm-cp-hex-input")?.value).toBe("#FFFFFF");
    await enterHex("#102030");
    expect(tints).toEqual({ primary: "#B44CFF", secondary: "#FFFFFF", glow: "#102030" });
  });

  it("marks the colour of the palette when it is the same", async () => {
    await show(<Colors />);
    await press("Custom color");
    await enterHex("7dff00");
    expect(active()).toEqual(["#7DFF00"]);
  });

  it("closes for a colour of the palette and remembers the one that was made", async () => {
    await show(<Colors />);
    await press("Custom color");
    await act(async () => {
      document
        .querySelector('.tm-cp-rows [aria-label="Red"]')
        ?.dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true }));
    });
    expect(tints.primary).toBe("#00FFFF");
    await press("#FF0000");
    expect(tints.primary).toBe("#FF0000");
    expect(document.querySelector(".tm-cp")).toBeNull();
    expect(recentColors()).toEqual(["#00FFFF"]);
  });
});

describe("the Custom colour on Android", () => {
  beforeEach(() => window.history.replaceState(null, "", "/?shell=mobile"));

  it("opens a sheet over the Colors sheet, and Escape closes only that", async () => {
    await show(<InSheet />);
    await press("Custom color");
    const picker = document.querySelector<HTMLElement>(".tm-cp.is-sheet")!;
    expect(picker.classList.contains("is-compact")).toBe(false);
    await act(async () => {
      picker.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
      );
    });
    expect(document.querySelector(".tm-cp")).toBeNull();
    expect(sheetOpen).toBe(true);
    expect(document.activeElement).toBe(named("Custom color"));

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", cancelable: true }));
    });
    expect(sheetOpen).toBe(false);
  });
});
