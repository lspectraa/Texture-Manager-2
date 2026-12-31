/**
 * @vitest-environment jsdom
 *
 * The user's own patterns in the layer style of Mass FX and Icon FX.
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
  massFxPatternInUse,
  type FxTool,
  type MassFxEffect,
  type MassFxHistory,
  type MassFxOptions,
} from "../../../domain/massFx";
import { initAppI18n } from "../../../i18n";
import type { CustomPattern } from "../../../services/tauriCustomPatterns";
import { LayerStyleEditor } from "./LayerStyleEditor";

const mocks = vi.hoisted(() => ({ invoke: vi.fn(), pickUserFile: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.invoke }));
vi.mock("../../../services/tauriPicker", () => ({ pickUserFile: mocks.pickUserFile }));

const pattern = (digit: string, name: string): CustomPattern => ({
  id: digit.repeat(32),
  name,
  width: 8,
  height: 8,
  thumb: `data:image/png;base64,${name}`,
});
const LAVA = pattern("a", "Lava");
const WOOD = pattern("b", "");
const NEW = pattern("c", "Stars");

/** The engine's folder of patterns. Like the app's list of them, it outlives a test. */
let stored: CustomPattern[] = [LAVA, WOOD];
let refusal: string | null = null;

const engine = async (command: string, args: { id?: string; sourcePath?: string }) => {
  if (refusal && command !== "custom_patterns_list_cmd") {
    throw refusal;
  }
  switch (command) {
    case "custom_patterns_list_cmd":
      return [...stored];
    case "custom_pattern_add_cmd": {
      const added = args.sourcePath === "/pictures/lava.png" ? LAVA : NEW;
      stored = [...stored.filter(({ id }) => id !== added.id), added];
      return added;
    }
    case "custom_pattern_remove_cmd":
      stored = stored.filter(({ id }) => id !== args.id);
      return null;
    default:
      throw new Error(`unexpected ${command}`);
  }
};
const called = (command: string): unknown[] =>
  mocks.invoke.mock.calls.filter(([name]) => name === command).map(([, args]) => args);

let root: Root | null = null;
let latest: MassFxHistory;

function Harness({ tool, start }: { tool: FxTool; start: MassFxOptions }): ReactElement {
  const [history, dispatch] = useReducer(massFxHistoryReducer, start, initialMassFxHistory);
  latest = history;
  return <LayerStyleEditor history={history} onHistory={dispatch} tool={tool} />;
}

const settle = async (): Promise<void> => {
  await act(async () => {
    for (let turn = 0; turn < 10; turn += 1) await Promise.resolve();
  });
};

async function show(effects: MassFxEffect[], tool: FxTool = "massFx"): Promise<void> {
  const start = defaultMassFxOptions();
  start.style.effects = effects;
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root?.render(<Harness tool={tool} start={start} />));
  await settle();
}

const overlay = (customId: string | null): MassFxEffect => {
  const effect = defaultMassFxEffect("patternOverlay");
  return customId === null
    ? effect
    : { ...effect, fill: { ...effect.fill, pattern: "custom", customId } };
};

const buttons = (label: string): HTMLButtonElement[] =>
  [...document.querySelectorAll<HTMLButtonElement>(".tm-fx-pattern button")].filter(
    (node) => node.textContent?.trim() === label,
  );
async function press(label: string): Promise<void> {
  const [found] = buttons(label);
  if (!found) throw new Error(`missing ${label}`);
  await act(async () => found.click());
  await settle();
}

const trigger = (): HTMLButtonElement =>
  document.querySelector<HTMLButtonElement>(".tm-fx-pattern .tm-app-select-trigger")!;
const chosen = (): string => trigger().textContent ?? "";
const menu = (): HTMLButtonElement[] => [
  ...document.querySelectorAll<HTMLButtonElement>(".tm-fx-pattern [role=option]"),
];
async function openMenu(): Promise<void> {
  if (menu().length === 0) await act(async () => trigger().click());
}

const fill = () => massFxPatternInUse(latest.present.style.effects[0]);
const alert = (): string | undefined =>
  document.querySelector(".tm-fx-pattern [role=alert]")?.textContent ?? undefined;
const missingNote = (): string | undefined =>
  document.querySelector(".tm-fx-missing-pattern")?.textContent ?? undefined;

beforeEach(async () => {
  await initAppI18n("en");
  // jsdom has no layout, and the open menu scrolls to its choice.
  Element.prototype.scrollIntoView = () => undefined;
  (window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = {};
  refusal = null;
  mocks.invoke.mockReset().mockImplementation(engine);
  mocks.pickUserFile.mockReset();
});

afterEach(async () => {
  await act(async () => root?.unmount());
  document.body.replaceChildren();
  delete (window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
});

// The app keeps the list for as long as it runs, so the first test is the one that sees it loaded.
describe("custom patterns", () => {
  it("offers no way to add a pattern while there is no engine to keep it", async () => {
    delete (window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
    await show([overlay(null)]);
    expect(chosen()).toBe("Checker");
    expect(buttons("Add pattern…")).toEqual([]);
    expect(mocks.invoke).not.toHaveBeenCalled();
  });

  it("are not read for a style that has no use for them", async () => {
    await show([defaultMassFxEffect("dropShadow")]);
    expect(mocks.invoke).not.toHaveBeenCalled();
  });

  it("are listed after the built-in ones and can be chosen", async () => {
    await show([overlay(null)]);
    expect(called("custom_patterns_list_cmd")).toHaveLength(1);
    await openMenu();
    const labels = menu().map((node) => node.textContent);
    expect(labels.slice(0, 2)).toEqual(["Checker", "Dots"]);
    expect(labels.slice(-2)).toEqual(["Lava", "Unnamed pattern"]);
    const headings = [...document.querySelectorAll(".tm-app-select-group")];
    expect(headings.map((node) => node.textContent)).toEqual(["Built-in", "Your patterns"]);
    expect(menu().slice(-2)[0].querySelector("img")?.src).toBe(LAVA.thumb);

    await act(async () => menu().slice(-2)[0].click());
    expect(fill()).toMatchObject({ pattern: "custom", customId: LAVA.id });
    expect(chosen()).toBe("Lava");
    expect(missingNote()).toBeUndefined();

    // Back to a built-in one, which leaves no id behind.
    await openMenu();
    await act(async () => menu()[1].click());
    expect(fill()).toMatchObject({ pattern: "dots", customId: "" });
    expect(buttons("Remove pattern")).toEqual([]);
  });

  it.each<[string, FxTool, MassFxEffect]>([
    ["a pattern overlay", "massFx", overlay(null)],
    ["a stroke", "iconFx", { ...defaultMassFxEffect("stroke"), fillType: "pattern" }],
    ["the texture of a bevel", "iconFx", { ...defaultMassFxEffect("bevelEmboss"), textureEnabled: true }],
  ])("can be added from the page of %s, which then uses it", async (_name, tool, effect) => {
    stored = [LAVA, WOOD];
    mocks.pickUserFile.mockResolvedValue("/pictures/stars.webp");
    await show([effect], tool);
    await press("Add pattern…");
    const [asked] = mocks.pickUserFile.mock.calls[0] as [{ extensions: string[] }];
    expect(asked.extensions).toEqual(expect.arrayContaining(["png", "jpg", "webp"]));
    expect(called("custom_pattern_add_cmd")).toEqual([{ sourcePath: "/pictures/stars.webp" }]);
    expect(fill()).toMatchObject({ pattern: "custom", customId: NEW.id });
    expect(chosen()).toBe("Stars");
    await openMenu();
    expect(menu().filter((node) => node.textContent === "Stars")).toHaveLength(1);
  });

  it("changes nothing when no picture is picked, and says why one is refused", async () => {
    await show([overlay(null)]);
    mocks.pickUserFile.mockResolvedValueOnce(null);
    await press("Add pattern…");
    expect(called("custom_pattern_add_cmd")).toEqual([]);

    refusal = "invalid operation: A pattern can be at most 1024 x 1024 pixels.";
    mocks.pickUserFile.mockResolvedValue("/pictures/huge.png");
    await press("Add pattern…");
    expect(alert()).toBe("A pattern can be at most 1024 x 1024 pixels.");
    // The hint of the button that was just pressed opens below it and would cover the message.
    const message = document.querySelector(".tm-fx-pattern [role=alert]")!;
    expect(
      message.compareDocumentPosition(buttons("Add pattern…")[0]) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(fill()).toMatchObject({ pattern: "checker", customId: "" });
    expect(buttons("Add pattern…")[0].disabled).toBe(false);

    mocks.pickUserFile.mockRejectedValueOnce(new Error("no dialog"));
    await press("Add pattern…");
    expect(alert()).toBe("no dialog");
  });

  it("keeps what was changed while the picture was being picked", async () => {
    let pick: (path: string) => void = () => undefined;
    mocks.pickUserFile.mockReturnValue(new Promise<string>((resolve) => (pick = resolve)));
    await show([overlay(null)]);
    await press("Add pattern…");
    const scale = document.querySelector<HTMLInputElement>('input[type=range][aria-label="Scale"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(scale, "250");
      scale.dispatchEvent(new Event("input", { bubbles: true }));
    });
    pick("/pictures/stars.webp");
    await settle();
    expect(fill()).toMatchObject({ pattern: "custom", customId: NEW.id, scale: 250 });
  });

  it("are removed after a question, and a style that used one says that it is gone", async () => {
    await show([defaultMassFxEffect("dropShadow"), overlay(LAVA.id)], "iconFx");
    const row = [...document.querySelectorAll<HTMLButtonElement>(".tm-fx-row-name")].find(
      (node) => node.textContent === "Pattern Overlay",
    );
    await act(async () => row?.click());
    expect(chosen()).toBe("Lava");

    await press("Remove pattern");
    expect(document.querySelector(".tm-fx-pattern-confirm p")?.textContent).toContain("“Lava”");
    await press("Cancel");
    expect(called("custom_pattern_remove_cmd")).toEqual([]);
    expect(chosen()).toBe("Lava");

    await press("Remove pattern");
    await press("Remove pattern");
    expect(called("custom_pattern_remove_cmd")).toEqual([{ id: LAVA.id }]);
    expect(chosen()).toBe("Removed pattern");
    expect(missingNote()).toContain("The custom pattern of Pattern Overlay was removed");
    // The style is not changed behind the user's back, so adding the picture again repairs it.
    expect(latest.past).toEqual([]);
    await openMenu();
    expect(menu().slice(-1)[0].disabled).toBe(true);

    mocks.pickUserFile.mockResolvedValue("/pictures/lava.png");
    await press("Add pattern…");
    expect(chosen()).toBe("Lava");
    expect(missingNote()).toBeUndefined();
  });

  it("say so when they are gone before the tool is opened, unless the effect is off", async () => {
    const gone = "f".repeat(32);
    await show([{ ...overlay(gone), enabled: false }]);
    expect(missingNote()).toBeUndefined();
    await act(async () => root?.unmount());
    await show([overlay(gone)]);
    expect(missingNote()).toContain("Pattern Overlay");
    // Another pattern puts it right.
    await openMenu();
    await act(async () => menu()[1].click());
    expect(missingNote()).toBeUndefined();
    expect(fill()).toMatchObject({ pattern: "dots", customId: "" });
  });
});
