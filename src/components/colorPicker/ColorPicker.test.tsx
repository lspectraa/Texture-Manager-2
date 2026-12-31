/**
 * @vitest-environment jsdom
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { act, useState, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { initAppI18n } from "../../i18n";
import { resetMobileHistoryForTests } from "../../utils/mobileHistory";
import { ColorInspector } from "./ColorInspector";
import { ColorTrigger } from "./ColorTrigger";
import {
  RECENT_COLORS_STORAGE_KEY,
  recentColors,
  recordRecentColor,
  reloadRecentColorsForTests,
} from "./recentColors";
import { useColorPicker } from "./useColorPicker";

const DESKTOP_AGENT = navigator.userAgent;
const MAC_AGENT = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15";
const ANDROID_AGENT = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36";

let root: Root;
/** Every change of the first field, as the app gets it. */
let changes: [string, number | undefined][] = [];
let commits = 0;
/** Sets the first field from outside, as undo does. */
let setOutside: (hex: string) => void = () => undefined;

function Field({
  label,
  start,
  alpha: startAlpha,
  first = false,
  disabled = false,
}: {
  label: string;
  start: string;
  alpha?: number;
  first?: boolean;
  disabled?: boolean;
}): ReactElement {
  const [hex, setHex] = useState(start);
  const [alpha, setAlpha] = useState(startAlpha);
  const picker = useColorPicker(disabled);
  if (first) {
    setOutside = setHex;
  }
  return (
    <div>
      <ColorTrigger {...picker.triggerProps()} label={label} hex={hex} alpha={alpha} />
      {picker.open ? (
        <ColorInspector
          {...picker.inspectorProps}
          title={`${label} · Color`}
          value={hex}
          alpha={
            alpha === undefined ? undefined : { value: alpha, defaultValue: 1, resetHint: "Reset" }
          }
          onChange={(next, nextAlpha) => {
            if (first) {
              changes.push([next, nextAlpha]);
            }
            setHex(next);
            if (nextAlpha !== undefined) {
              setAlpha(nextAlpha);
            }
          }}
          onCommit={() => {
            commits += 1;
          }}
        />
      ) : null}
    </div>
  );
}

const trigger = (label: string): HTMLButtonElement => {
  const found = [...document.querySelectorAll<HTMLButtonElement>(".tm-cp-trigger")].find((node) =>
    node.getAttribute("aria-label")?.startsWith(`${label}, `),
  );
  if (!found) throw new Error(`missing ${label}`);
  return found;
};
const inspector = (): HTMLElement | null => document.querySelector<HTMLElement>(".tm-cp");
/** The slider of a channel in the rows, or in the colour area with `area`. */
const slider = (name: string, area = false): HTMLElement => {
  const scope = area ? ".tm-cp-top" : ".tm-cp-rows";
  const found = document.querySelector<HTMLElement>(`${scope} [role="slider"][aria-label="${name}"]`);
  if (!found) throw new Error(`missing slider ${name}`);
  return found;
};
const input = (name: string): HTMLInputElement => {
  const found = document.querySelector<HTMLInputElement>(`.tm-cp input[aria-label="${name}"]`);
  if (!found) throw new Error(`missing field ${name}`);
  return found;
};
const swatches = (): (string | null)[] =>
  [...document.querySelectorAll(".tm-cp-swatches button")].map((node) =>
    node.getAttribute("aria-label"),
  );
const lastChange = (): [string, number | undefined] | undefined => changes[changes.length - 1];

async function click(node: Element | null | undefined): Promise<void> {
  if (!(node instanceof HTMLElement)) throw new Error("nothing to click");
  await act(async () => node.click());
}
async function key(node: Element | null, name: string, init: KeyboardEventInit = {}): Promise<Event> {
  const event = new KeyboardEvent("keydown", {
    key: name,
    bubbles: true,
    cancelable: true,
    ...init,
  });
  await act(async () => {
    node?.dispatchEvent(event);
    node?.dispatchEvent(new KeyboardEvent("keyup", { key: name, bubbles: true }));
  });
  return event;
}
async function type(field: HTMLInputElement, text: string): Promise<void> {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  await act(async () => {
    field.focus();
    setter?.call(field, text);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function pointer(node: Element, name: string, x: number, y: number): Promise<void> {
  const event = new MouseEvent(name, { bubbles: true, cancelable: true, clientX: x, clientY: y });
  await act(async () => {
    node.dispatchEvent(event);
  });
}
function sized(node: HTMLElement, width: number, height: number): HTMLElement {
  node.getBoundingClientRect = () => new DOMRect(0, 0, width, height);
  return node;
}

async function show(fields: ReactElement): Promise<void> {
  const container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  await act(async () => root.render(fields));
}
const useAgent = (agent: string): void => {
  Object.defineProperty(navigator, "userAgent", { value: agent, configurable: true });
};

beforeEach(async () => {
  await initAppI18n("en");
  localStorage.clear();
  reloadRecentColorsForTests();
  changes = [];
  commits = 0;
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  delete (window as { EyeDropper?: unknown }).EyeDropper;
  useAgent(DESKTOP_AGENT);
  resetMobileHistoryForTests();
});

describe("opening the colour picker", () => {
  it("shows the inspector below the field and leaves the colour as it is", async () => {
    await show(<Field label="Stroke" start="#FF7A1A" first />);
    expect(inspector()).toBeNull();
    expect(trigger("Stroke").getAttribute("aria-label")).toBe("Stroke, #FF7A1A");

    await click(trigger("Stroke"));
    expect(trigger("Stroke").getAttribute("aria-expanded")).toBe("true");
    expect(inspector()?.id).toBe(trigger("Stroke").getAttribute("aria-controls"));
    expect(inspector()?.getAttribute("role")).toBe("group");
    expect(inspector()?.getAttribute("aria-label")).toBe("Stroke · Color");

    await click(trigger("Stroke"));
    expect(inspector()).toBeNull();
    expect(changes).toEqual([]);
    expect(commits).toBe(0);
    expect(recentColors()).toEqual([]);
  });

  it("keeps one picker open at most", async () => {
    await show(
      <>
        <Field label="Highlight" start="#FFFFFF" />
        <Field label="Shadow" start="#000000" />
      </>,
    );
    await click(trigger("Highlight"));
    await click(trigger("Shadow"));
    expect(document.querySelectorAll(".tm-cp")).toHaveLength(1);
    expect(trigger("Highlight").getAttribute("aria-expanded")).toBe("false");
    expect(trigger("Shadow").getAttribute("aria-expanded")).toBe("true");
  });

  it("does not open for a disabled colour", async () => {
    await show(<Field label="Stroke" start="#FF7A1A" disabled />);
    await click(trigger("Stroke"));
    expect(inspector()).toBeNull();
  });

  it("opens and moves into the inspector with Arrow Down, and Escape goes back", async () => {
    await show(<Field label="Stroke" start="#FF7A1A" first />);
    trigger("Stroke").focus();
    await key(trigger("Stroke"), "ArrowDown");
    expect(inspector()?.contains(document.activeElement)).toBe(true);

    const escape = await key(document.activeElement, "Escape");
    expect(inspector()).toBeNull();
    expect(document.activeElement).toBe(trigger("Stroke"));
    // The app goes Home on an Escape that nobody handled.
    expect(escape.defaultPrevented).toBe(true);
  });

  it("comes back closed after its field was off the page", async () => {
    await show(<Field key="a" label="Stroke" start="#FF7A1A" />);
    await click(trigger("Stroke"));
    await act(async () => root.render(<p>Another effect</p>));
    await act(async () => root.render(<Field key="a" label="Stroke" start="#FF7A1A" />));
    expect(inspector()).toBeNull();
  });
});

describe("choosing a colour", () => {
  it("takes #RGB and #RRGGBB, with and without #, and gives uppercase #RRGGBB", async () => {
    await show(<Field label="Stroke" start="#000000" first />);
    await click(trigger("Stroke"));
    for (const [text, expected] of [
      ["#1ab", "#11AABB"],
      ["f0c", "#FF00CC"],
      ["#a1b2c3", "#A1B2C3"],
      ["00ff7d", "#00FF7D"],
    ]) {
      await type(input("Hex color"), text);
      await key(input("Hex color"), "Enter");
      expect(lastChange()).toEqual([expected, undefined]);
      expect(input("Hex color").value).toBe(expected);
    }
  });

  it("goes back to the colour when the hex text is no colour, and when Escape drops it", async () => {
    await show(<Field label="Stroke" start="#FF7A1A" first />);
    await click(trigger("Stroke"));
    await type(input("Hex color"), "#12345");
    await act(async () => input("Hex color").blur());
    expect(input("Hex color").value).toBe("#FF7A1A");

    await type(input("Hex color"), "#123456");
    await key(input("Hex color"), "Escape");
    expect(inspector()).toBeNull();
    expect(changes).toEqual([]);
  });

  it("clamps the numbers of the channels", async () => {
    await show(<Field label="Particle" start="#804020" alpha={0.5} first />);
    await click(trigger("Particle"));
    for (const [name, text, expected] of [
      ["Red", "999", "#FF4020"],
      ["Green", "-5", "#FF0020"],
      ["Saturation", "0", "#FFFFFF"],
      ["Brightness", "50%", "#808080"],
    ]) {
      await type(input(name), text);
      await key(input(name), "Enter");
      expect(lastChange()).toEqual([expected, 0.5]);
    }
    await type(input("Alpha"), "0,256");
    await key(input("Alpha"), "Enter");
    expect(lastChange()).toEqual(["#808080", 0.26]);
    await type(input("Alpha"), "7");
    await key(input("Alpha"), "Enter");
    expect(lastChange()).toEqual(["#808080", 1]);
  });

  it("steps with the arrow keys, by ten with Shift, and to the ends with Home and End", async () => {
    await show(<Field label="Particle" start="#804020" alpha={0.5} first />);
    await click(trigger("Particle"));
    const steps: [string, string, KeyboardEventInit, [string, number]][] = [
      ["Red", "ArrowRight", {}, ["#814020", 0.5]],
      ["Red", "ArrowLeft", { shiftKey: true }, ["#774020", 0.5]],
      ["Red", "Home", {}, ["#004020", 0.5]],
      ["Red", "End", {}, ["#FF4020", 0.5]],
      ["Alpha", "ArrowRight", {}, ["#FF4020", 0.51]],
      ["Alpha", "ArrowRight", { shiftKey: true }, ["#FF4020", 0.61]],
    ];
    for (const [name, pressed, init, expected] of steps) {
      const before = commits;
      const event = await key(slider(name), pressed, init);
      expect(lastChange()).toEqual(expected);
      expect(event.defaultPrevented).toBe(true);
      // Each key press is one step for undo.
      expect(commits).toBe(before + 1);
    }
  });

  it("does not hand its arrow keys to the shortcuts of the page", async () => {
    await show(<Field label="Stroke" start="#804020" first />);
    await click(trigger("Stroke"));
    const page = vi.fn();
    window.addEventListener("keydown", page);
    await key(slider("Red"), "ArrowRight");
    await key(slider("Saturation", true), "ArrowUp");
    await key(input("Green"), "ArrowUp");
    window.removeEventListener("keydown", page);
    expect(page).not.toHaveBeenCalled();
    expect(changes).toHaveLength(3);
  });

  it("follows a drag live and commits it once", async () => {
    await show(<Field label="Stroke" start="#FF0000" first />);
    await click(trigger("Stroke"));
    const area = sized(document.querySelector<HTMLElement>(".tm-cp-sv")!, 100, 100);
    await pointer(area, "pointerdown", 50, 0);
    await pointer(area, "pointermove", 50, 50);
    await pointer(area, "pointermove", 400, 50);
    expect(changes.map(([hex]) => hex)).toEqual(["#FF8080", "#804040", "#800000"]);
    expect(commits).toBe(0);
    expect(recentColors()).toEqual([]);
    await pointer(area, "pointerup", 400, 50);
    expect(commits).toBe(1);
    await pointer(area, "pointermove", 10, 10);
    expect(changes).toHaveLength(3);
  });

  it("keeps the hue while the colour is grey or black", async () => {
    await show(<Field label="Stroke" start="#0000FF" first />);
    await click(trigger("Stroke"));
    const area = sized(document.querySelector<HTMLElement>(".tm-cp-sv")!, 100, 100);
    await pointer(area, "pointerdown", 100, 0);
    await pointer(area, "pointermove", 0, 0);
    expect(lastChange()?.[0]).toBe("#FFFFFF");
    await pointer(area, "pointermove", 0, 100);
    expect(lastChange()?.[0]).toBe("#000000");
    expect(slider("Hue").getAttribute("aria-valuenow")).toBe("240");
    await pointer(area, "pointermove", 100, 0);
    expect(lastChange()?.[0]).toBe("#0000FF");
  });

  it("puts the default opacity back with a double-click", async () => {
    await show(<Field label="Particle" start="#FF9900" alpha={0.3} first />);
    await click(trigger("Particle"));
    const track = sized(slider("Alpha", true), 12, 100);
    for (let press = 0; press < 2; press += 1) {
      await pointer(track, "pointerdown", 6, 40);
      await pointer(track, "pointerup", 6, 40);
    }
    expect(lastChange()).toEqual(["#FF9900", 1]);
  });

  it("announces a finished change only", async () => {
    await show(<Field label="Particle" start="#FF0000" alpha={0.5} first />);
    await click(trigger("Particle"));
    const status = (): string | null | undefined => inspector()?.querySelector('[role="status"]')?.textContent;
    const area = sized(document.querySelector<HTMLElement>(".tm-cp-sv")!, 100, 100);
    await pointer(area, "pointerdown", 0, 0);
    expect(status()).toBe("");
    await pointer(area, "pointerup", 0, 0);
    expect(status()).toBe("#FFFFFF, alpha 0.50");
  });

  it("hides the RGB rows when HSV is chosen, also in the next picker", async () => {
    await show(
      <>
        <Field label="One" start="#FF7A1A" />
        <Field label="Two" start="#FF7A1A" />
      </>,
    );
    await click(trigger("One"));
    const rows = (): string[] =>
      [...document.querySelectorAll(".tm-cp-rows .tm-cp-lab")].map((node) => node.textContent ?? "");
    const mode = (name: string): Element | undefined =>
      [...document.querySelectorAll('.tm-cp-seg [role="radio"]')].find((node) => node.textContent === name);
    expect(rows()).toEqual(["H", "S", "V", "R", "G", "B"]);
    await click(mode("HSV"));
    expect(rows()).toEqual(["H", "S", "V"]);
    await click(trigger("Two"));
    expect(rows()).toEqual(["H", "S", "V"]);
    await click(mode("RGB"));
    expect(rows()).toEqual(["H", "S", "V", "R", "G", "B"]);
  });
});

describe("recent colours", () => {
  it("records a drag once, when the picker closes", async () => {
    await show(<Field label="Stroke" start="#FF0000" first />);
    await click(trigger("Stroke"));
    const area = sized(document.querySelector<HTMLElement>(".tm-cp-sv")!, 100, 100);
    await pointer(area, "pointerdown", 50, 0);
    await pointer(area, "pointermove", 50, 50);
    await pointer(area, "pointerup", 50, 50);
    expect(recentColors()).toEqual([]);
    await click(trigger("Stroke"));
    expect(recentColors()).toEqual(["#804040"]);
    expect(JSON.parse(localStorage.getItem(RECENT_COLORS_STORAGE_KEY) ?? "")).toEqual(["#804040"]);
  });

  it("does not record a colour that was undone", async () => {
    await show(<Field label="Stroke" start="#FF0000" first />);
    await click(trigger("Stroke"));
    await key(slider("Green"), "End");
    await act(async () => setOutside("#FF0000"));
    await click(trigger("Stroke"));
    expect(recentColors()).toEqual([]);
  });

  it("shares twelve colours at most, newest first and each one once", async () => {
    const made = Array.from({ length: 14 }, (_, index) => `#0000${(16 + index).toString(16).toUpperCase()}`);
    made.forEach(recordRecentColor);
    recordRecentColor(made[8]);
    expect(recentColors()).toHaveLength(12);
    expect(recentColors().slice(0, 3)).toEqual([made[8], made[13], made[12]]);
    expect(new Set(recentColors()).size).toBe(12);
  });

  it("takes a colour from the list and keeps the opacity", async () => {
    recordRecentColor("#112233");
    recordRecentColor("#445566");
    await show(<Field label="Particle" start="#FF0000" alpha={0.4} first />);
    await click(trigger("Particle"));
    expect(swatches()).toEqual(["#445566", "#112233"]);
    await click(document.querySelector('.tm-cp-swatches [aria-label="#112233"]'));
    expect(changes).toEqual([["#112233", 0.4]]);
    expect(commits).toBe(1);
    expect(swatches()).toEqual(["#112233", "#445566"]);
  });

  it("ignores what is not a colour in the storage", async () => {
    localStorage.setItem(RECENT_COLORS_STORAGE_KEY, '["#abc", 7, "red", "#AABBCC", null, "#010203"]');
    reloadRecentColorsForTests();
    expect(recentColors()).toEqual(["#AABBCC", "#010203"]);
    localStorage.setItem(RECENT_COLORS_STORAGE_KEY, "{broken");
    reloadRecentColorsForTests();
    expect(recentColors()).toEqual([]);
  });

  it("goes on without a storage", async () => {
    const setItem = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("full");
    });
    recordRecentColor("#123456");
    setItem.mockRestore();
    expect(recentColors()).toEqual(["#123456"]);
  });

  it("hides the section while there are none", async () => {
    await show(<Field label="Stroke" start="#FF0000" first />);
    await click(trigger("Stroke"));
    expect(document.querySelector(".tm-cp-recent")).toBeNull();
    await type(input("Hex color"), "#00FF00");
    await key(input("Hex color"), "Enter");
    expect(swatches()).toEqual(["#00FF00"]);
  });
});

describe("what the platform offers", () => {
  it("shows the eyedropper only where the browser has one", async () => {
    await show(<Field label="Stroke" start="#FF0000" first />);
    await click(trigger("Stroke"));
    expect(document.querySelector(".tm-cp-eye")).toBeNull();
    await click(trigger("Stroke"));

    let answer: () => Promise<{ sRGBHex: string }> = async () => ({ sRGBHex: "#0a0b0c" });
    (window as { EyeDropper?: unknown }).EyeDropper = class {
      open = (): Promise<{ sRGBHex: string }> => answer();
    };
    await click(trigger("Stroke"));
    await click(document.querySelector(".tm-cp-eye"));
    expect(changes).toEqual([["#0A0B0C", undefined]]);
    expect(recentColors()).toEqual(["#0A0B0C"]);

    answer = () => Promise.reject(new DOMException("cancelled", "AbortError"));
    await click(document.querySelector(".tm-cp-eye"));
    expect(changes).toHaveLength(1);
  });

  it("offers the panel of macOS there, and no stock colour input anywhere else", async () => {
    await show(<Field label="Stroke" start="#FF0000" first />);
    await click(trigger("Stroke"));
    expect(document.querySelector('input[type="color"]')).toBeNull();
    await click(trigger("Stroke"));

    useAgent(MAC_AGENT);
    await click(trigger("Stroke"));
    const native = document.querySelector<HTMLInputElement>('.tm-cp-system input[type="color"]')!;
    const opened = vi.fn();
    native.addEventListener("click", opened);
    await click(document.querySelector(".tm-cp-system button"));
    expect(opened).toHaveBeenCalledTimes(1);
    await type(native, "#00aa11");
    expect(changes).toEqual([["#00AA11", undefined]]);
    expect(recentColors()).toEqual([]);
    await act(async () => {
      native.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(commits).toBe(1);
    expect(recentColors()).toEqual(["#00AA11"]);
  });
});

describe("the stock colour input", () => {
  it("is in no other source file", () => {
    const sources = import.meta.glob<string>("../../**/*.tsx", {
      query: "?raw",
      import: "default",
      eager: true,
    });
    const users = Object.entries(sources).flatMap(([path, text]) =>
      !path.endsWith(".test.tsx") && /type=["{'"]+color/.test(text) ? [path] : [],
    );
    expect(Object.keys(sources).length).toBeGreaterThan(50);
    expect(users).toEqual(["./ColorInspector.tsx"]);
  });
});

describe("the sheet on Android", () => {
  beforeEach(() => useAgent(ANDROID_AGENT));

  it("is a dialog that keeps the focus and gives it back", async () => {
    await show(<Field label="Stroke" start="#FF0000" first />);
    trigger("Stroke").focus();
    await click(trigger("Stroke"));
    const sheet = inspector()!;
    expect(sheet.getAttribute("role")).toBe("dialog");
    expect(sheet.getAttribute("aria-modal")).toBe("true");
    expect(sheet.closest(".tm-cp-sheet-root")?.parentElement).toBe(document.body);
    expect(sheet.contains(document.activeElement)).toBe(true);

    await key(document.activeElement, "Tab", { shiftKey: true });
    const last = document.activeElement;
    expect(last?.getAttribute("aria-label")).toBe("Hex color");
    await key(last, "Tab");
    expect(document.activeElement?.closest(".tm-cp-seg")).not.toBeNull();

    await click(document.querySelector(".tm-cp-close"));
    expect(inspector()).toBeNull();
    expect(document.activeElement).toBe(trigger("Stroke"));
  });

  it("closes with the scrim and with Back", async () => {
    await show(<Field label="Stroke" start="#FF0000" first />);
    await click(trigger("Stroke"));
    await click(document.querySelector(".tm-cp-sheet-back"));
    expect(inspector()).toBeNull();
    await act(async () => new Promise((done) => setTimeout(done, 20)));

    await click(trigger("Stroke"));
    await act(async () => {
      window.history.back();
      await new Promise((done) => setTimeout(done, 20));
    });
    expect(inspector()).toBeNull();
    expect(changes).toEqual([]);
  });
});
