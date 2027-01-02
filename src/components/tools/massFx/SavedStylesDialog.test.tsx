/**
 * @vitest-environment jsdom
 *
 * The saved styles in Mass FX and Icon FX, which are the ones of Menu Maker.
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { act, useReducer, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  MASS_FX_STORAGE_KEY,
  defaultMassFxEffect,
  defaultMassFxOptions,
  initialMassFxHistory,
  massFxHistoryReducer,
  type FxTool,
  type MassFxEffect,
  type MassFxHistory,
  type MassFxOptions,
  type MassFxStyle,
} from "../../../domain/massFx";
import type { MenuFxSavedStyle } from "../../../domain/menuMaker";
import { useMassFxHistory } from "../../../hooks/useMassFxHistory";
import { initAppI18n } from "../../../i18n";
import { MassFxToolPanel } from "../MassFxToolPanel";
import { LayerStyleEditor } from "./LayerStyleEditor";

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  open: vi.fn(),
  save: vi.fn(),
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.invoke }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: mocks.open, save: mocks.save }));

const styleOf = (...effects: MassFxEffect[]): MassFxStyle => ({
  ...defaultMassFxOptions().style,
  effects,
});
const stroke = (size: number): MassFxEffect => ({ ...defaultMassFxEffect("stroke"), size });
const glow = (size: number): MassFxEffect => ({ ...defaultMassFxEffect("outerGlow"), size });
/** A file of the library, as Menu Maker writes it. */
const file = (id: string, name: string, style: MassFxStyle): MenuFxSavedStyle => ({
  format: "tm2-menu-fx-style",
  schema: 1,
  id,
  name,
  style,
  createdAt: "2026-12-31T19:04:00Z",
  updatedAt: "2026-12-31T19:04:00Z",
});

/** The library on disk. It outlives a session of the app. */
let stored: MenuFxSavedStyle[] = [];
let refusal: string | null = null;
let nextId = 1;
const copy = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

type Args = { id: string | null; name: string; style: MassFxStyle; path: string };
const engine = async (command: string, args: Args): Promise<unknown> => {
  if (refusal && command.startsWith("menu_maker_style_")) {
    throw refusal;
  }
  switch (command) {
    case "menu_maker_styles_list":
      return copy(stored);
    case "menu_maker_style_save": {
      const saved = file(args.id ?? `new-${nextId++}`, args.name, copy(args.style));
      stored = [...stored.filter(({ id }) => id !== saved.id), saved];
      return copy(saved);
    }
    case "menu_maker_style_delete":
      stored = stored.filter(({ id }) => id !== args.id);
      return null;
    case "menu_maker_style_import":
      stored = [...stored, file(`new-${nextId++}`, "From a file", styleOf(stroke(5)))];
      return copy(stored[stored.length - 1]);
    case "menu_maker_style_export":
      return null;
    case "custom_patterns_list_cmd":
      return [];
    case "mass_fx_preview_cmd":
      return { icons: [] };
    default:
      throw new Error(`unexpected ${command}`);
  }
};
const called = (command: string): Args[] =>
  mocks.invoke.mock.calls.filter(([name]) => name === command).map(([, args]) => args as Args);

let root: Root | null = null;
let latest: MassFxHistory;

/** Mass FX as the app has it: the style is kept between sessions. */
function MassFxSession(): ReactElement {
  const [history, dispatch] = useMassFxHistory();
  latest = history;
  return (
    <MassFxToolPanel
      inputDir=""
      outputDir=""
      history={history}
      onInputDirChange={() => undefined}
      onOutputDirChange={() => undefined}
      onHistory={dispatch}
      pickFolder={async () => undefined}
    />
  );
}

function Editor({ tool, start }: { tool: FxTool; start: MassFxOptions }): ReactElement {
  const [history, dispatch] = useReducer(massFxHistoryReducer, start, initialMassFxHistory);
  latest = history;
  return <LayerStyleEditor history={history} onHistory={dispatch} tool={tool} />;
}

const settle = (): Promise<void> =>
  act(async () => {
    for (let turn = 0; turn < 12; turn += 1) await Promise.resolve();
  });
async function show(element: ReactElement): Promise<void> {
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root?.render(element));
  await settle();
}
async function endSession(): Promise<void> {
  await act(async () => root?.unmount());
  root = null;
  document.body.replaceChildren();
}

const find = (label: string, scope: ParentNode = document): HTMLButtonElement | undefined =>
  [...scope.querySelectorAll<HTMLButtonElement>("button")].find(
    (node) => node.textContent?.trim() === label || node.getAttribute("aria-label") === label,
  );
function button(label: string, scope: ParentNode = document): HTMLButtonElement {
  const found = find(label, scope);
  if (!found) throw new Error(`missing button ${label}`);
  return found;
}
async function click(node: HTMLElement): Promise<void> {
  await act(async () => {
    // As a browser does: a button that is pressed has the focus.
    node.focus();
    node.click();
  });
  await settle();
}
const dialog = (): HTMLElement | null => document.querySelector('[data-menu-maker-dialog="styles"]');
const rows = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>("[data-style]")];
const names = (): string[] => rows().map((row) => row.querySelector("strong")?.textContent ?? "");
function row(name: string): HTMLElement {
  const found = rows().find((node) => node.querySelector("strong")?.textContent === name);
  if (!found) throw new Error(`missing style ${name}`);
  return found;
}
const nameField = (): HTMLInputElement =>
  document.querySelector<HTMLInputElement>('input[placeholder="Style name"]')!;
async function typeName(value: string): Promise<void> {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  await act(async () => {
    setter?.call(nameField(), value);
    nameField().dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function saveAs(name: string): Promise<void> {
  await typeName(name);
  await click(button("Save Style"));
}
const press = (target: EventTarget, key: string, init: KeyboardEventInit = {}): Promise<void> =>
  act(async () => {
    target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init }));
  });
const openStyles = (): Promise<void> => click(button("Saved Styles…"));
const keptStyle = (): MassFxOptions => JSON.parse(localStorage.getItem(MASS_FX_STORAGE_KEY)!);
const keep = (options: MassFxOptions): void =>
  localStorage.setItem(MASS_FX_STORAGE_KEY, JSON.stringify(options));

beforeEach(async () => {
  window.history.replaceState(null, "", "/?shell=desktop");
  localStorage.clear();
  stored = [
    file("gold-1", "Gold bevel", styleOf(defaultMassFxEffect("bevelEmboss"), stroke(8))),
    file("neon-1", "Neon outline", styleOf(stroke(4), glow(120))),
  ];
  refusal = null;
  Object.values(mocks).forEach((mock) => mock.mockReset());
  mocks.invoke.mockImplementation(engine);
  (window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = {};
  await initAppI18n("en");
});

afterEach(async () => {
  await endSession();
  delete (window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
});

describe("saved styles in Mass FX", () => {
  const LAST: MassFxOptions = {
    ...defaultMassFxOptions(),
    style: styleOf(stroke(200), { ...glow(7), enabled: false }),
    scaleWithQuality: false,
    pixelArt: "off",
    spriteTypes: { primary: false, secondary: true, extra: true, glow: false },
  };

  it("lists the styles Menu Maker saved, with the effects that are on", async () => {
    await show(<MassFxSession />);
    expect(called("menu_maker_styles_list")).toHaveLength(0);
    await openStyles();
    expect(dialog()?.textContent).toContain("Mass FX, Icon FX, Menu Maker and Font Maker share these styles.");
    expect(names()).toEqual(["Gold bevel", "Neon outline"]);
    expect(row("Neon outline").textContent).toContain("Stroke, Outer Glow");
  });

  it("saves the style on screen under a name, and the next session can use it", async () => {
    keep(LAST);
    await show(<MassFxSession />);
    await openStyles();
    await saveAs("  My look ");
    // Effects that are off are part of the style, and nothing but the style is saved.
    expect(called("menu_maker_style_save")).toEqual([{ id: null, name: "My look", style: LAST.style }]);
    expect(names()).toEqual(["Gold bevel", "Neon outline", "My look"]);
    expect(nameField().value).toBe("");

    await endSession();
    keep(defaultMassFxOptions());
    await show(<MassFxSession />);
    expect(latest.present).toEqual(defaultMassFxOptions());
    await openStyles();
    await click(button("Apply", row("My look")));
    expect(latest.present).toEqual({ ...defaultMassFxOptions(), style: LAST.style });
  });

  it("applies a style as one step to undo, and leaves every other option as it is", async () => {
    keep(LAST);
    await show(<MassFxSession />);
    await openStyles();
    await click(button("Apply", row("Gold bevel")));
    expect(latest.present).toEqual({ ...LAST, style: stored[0].style });
    expect(latest.past).toHaveLength(1);
    // The window is gone, the first effect of the style is open, and the keys are back where they were.
    expect(dialog()).toBeNull();
    expect(document.querySelector(".tm-fx-editor-head h4")?.textContent).toBe("Bevel & Emboss");
    expect(document.activeElement).toBe(button("Saved Styles…"));

    await click(button("Undo"));
    expect(latest.present).toEqual(LAST);
  });

  it("keeps the last style as before: no saved style is used until one is chosen", async () => {
    keep(LAST);
    await show(<MassFxSession />);
    expect(latest.present).toEqual(LAST);
    await openStyles();
    await saveAs("Copy of it");
    await click(button("Delete “Gold bevel”"));
    await click(button("Delete", row("Gold bevel")));
    await click(button("Close"));
    // Opening the list, saving and deleting change neither the style nor its steps.
    expect(latest.present).toEqual(LAST);
    expect(latest.past).toHaveLength(0);
    expect(keptStyle()).toEqual(LAST);

    // The next session starts from the last style, also when that is not a saved one.
    await endSession();
    await show(<MassFxSession />);
    expect(latest.present).toEqual(LAST);

    // A style that was chosen is the last one from then on, like every other change.
    await openStyles();
    await click(button("Apply", row("Neon outline")));
    const applied = { ...LAST, style: stored.find(({ id }) => id === "neon-1")!.style };
    expect(keptStyle()).toEqual(applied);
    await endSession();
    await show(<MassFxSession />);
    expect(latest.present).toEqual(applied);
    expect(latest.past).toHaveLength(0);
  });

  it("changes no saved style when the one that was applied is edited", async () => {
    await show(<MassFxSession />);
    await openStyles();
    const before = copy(stored);
    await click(button("Apply", row("Gold bevel")));
    await click(button("Delete the selected effect"));
    expect(latest.present.style.effects).toHaveLength(1);
    expect(stored).toEqual(before);
  });

  it("asks before a name is used twice, and replaces or keeps both as told", async () => {
    keep(LAST);
    await show(<MassFxSession />);
    await openStyles();
    await saveAs("gold BEVEL");
    expect(called("menu_maker_style_save")).toHaveLength(0);
    expect(dialog()?.textContent).toContain("There is already a style named “Gold bevel”.");
    expect(document.activeElement?.textContent).toBe("Cancel");
    await click(button("Cancel"));
    expect(nameField().value).toBe("gold BEVEL");
    expect(called("menu_maker_style_save")).toHaveLength(0);

    await click(button("Save Style"));
    await click(button("Keep Both"));
    expect(names()).toEqual(["Gold bevel", "Neon outline", "gold BEVEL"]);
    expect(stored[0].style.effects[0].type).toBe("bevelEmboss");

    // Which of the two would be replaced is not clear, so neither can be.
    await saveAs("Gold bevel");
    expect(find("Replace")).toBeUndefined();
    await click(button("Cancel"));

    await saveAs("Neon outline");
    await click(button("Replace"));
    expect(called("menu_maker_style_save")[1]).toMatchObject({ id: "neon-1", name: "Neon outline" });
    expect(stored.find(({ id }) => id === "neon-1")?.style).toEqual(LAST.style);
    expect(stored).toHaveLength(3);
  });

  it("saves under a name that is typed before the list is there, and still asks about it", async () => {
    keep(LAST);
    await show(<MassFxSession />);
    const old = copy(stored);
    let answer: () => void = () => undefined;
    mocks.invoke.mockImplementationOnce(
      () => new Promise((resolve) => (answer = () => resolve(old))),
    );
    await openStyles();
    expect(names()).toEqual([]);
    await saveAs("Gold bevel");
    expect(called("menu_maker_style_save")).toHaveLength(0);
    await click(button("Keep Both"));
    expect(names()).toEqual(["Gold bevel", "Neon outline", "Gold bevel"]);
    // The first answer comes last, and does not bring the old list back.
    await act(async () => answer());
    await settle();
    expect(names()).toHaveLength(3);
  });

  it("deletes a style only after asking", async () => {
    await show(<MassFxSession />);
    await openStyles();
    await click(button("Delete “Gold bevel”"));
    await click(button("Cancel", row("Gold bevel")));
    expect(called("menu_maker_style_delete")).toHaveLength(0);
    await click(button("Delete “Gold bevel”"));
    await click(button("Delete", row("Gold bevel")));
    expect(called("menu_maker_style_delete")).toEqual([{ id: "gold-1" }]);
    expect(names()).toEqual(["Neon outline"]);
  });

  it("has nothing to save without an effect, and says so", async () => {
    await show(<MassFxSession />);
    await openStyles();
    await typeName("Nothing");
    expect(button("Save Style").disabled).toBe(true);
    expect(dialog()?.textContent).toContain("Switch on an effect to save a style.");
  });

  it("shows why the engine refused, and keeps the name that was typed", async () => {
    keep(LAST);
    await show(<MassFxSession />);
    await openStyles();
    refusal = "invalid operation: the style library is full; delete a style first";
    await saveAs("One more");
    expect(dialog()?.querySelector('[role="alert"]')?.textContent).toBe(
      "The style library is full. Delete a style first.",
    );
    expect(nameField().value).toBe("One more");
    refusal = null;
    await click(button("Save Style"));
    expect(dialog()?.querySelector('[role="alert"]')).toBeNull();
    expect(names()).toContain("One more");
  });

  it("is used with the keyboard: Escape closes it, and its keys do not undo the style", async () => {
    keep(LAST);
    await show(<MassFxSession />);
    await openStyles();
    await click(button("Apply", row("Gold bevel")));
    await openStyles();
    expect(dialog()?.contains(document.activeElement)).toBe(true);
    await press(button("Apply", row("Gold bevel")), "z", { ctrlKey: true });
    expect(latest.past).toHaveLength(1);
    // The button with the focus goes away with the question, and the focus stays in the window.
    await click(button("Delete “Gold bevel”"));
    await click(button("Delete", row("Gold bevel")));
    expect(dialog()?.contains(document.activeElement)).toBe(true);
    await press(document.activeElement!, "Escape");
    expect(dialog()).toBeNull();
    expect(document.activeElement).toBe(button("Saved Styles…"));
  });

  it("brings styles in from files and writes them to files", async () => {
    await show(<MassFxSession />);
    await openStyles();
    mocks.open.mockResolvedValue("/home/you/look.json");
    await click(button("Import…"));
    expect(called("menu_maker_style_import")).toEqual([{ path: "/home/you/look.json" }]);
    expect(names()).toContain("From a file");
    mocks.save.mockResolvedValue("/home/you/gold.json");
    await click(button("Export “Gold bevel”"));
    expect(called("menu_maker_style_export")).toEqual([{ id: "gold-1", path: "/home/you/gold.json" }]);
    expect(dialog()?.querySelector('[role="status"]')?.textContent).toBe("Style “Gold bevel” was exported.");
  });

  it("says so when a file dialog cannot be opened, and can be used again", async () => {
    await show(<MassFxSession />);
    await openStyles();
    mocks.open.mockRejectedValue("no file dialog on this computer");
    await click(button("Import…"));
    expect(dialog()?.querySelector('[role="alert"]')?.textContent).toBe("no file dialog on this computer");
    expect(button("Apply", row("Gold bevel")).disabled).toBe(false);
  });

  it("works on the phone without the files and without naming Menu Maker", async () => {
    window.history.replaceState(null, "", "/?shell=mobile");
    await show(<MassFxSession />);
    await openStyles();
    expect(names()).toEqual(["Gold bevel", "Neon outline"]);
    expect(find("Import…")).toBeUndefined();
    expect(find("Export “Gold bevel”")).toBeUndefined();
    expect(dialog()?.textContent).not.toContain("Menu Maker");
    await click(button("Apply", row("Gold bevel")));
    expect(latest.present.style).toEqual(stored[0].style);
    expect(dialog()).toBeNull();
  });
});

describe("saved styles in Icon FX", () => {
  const LOWERED = /Icon FX allows up to 50 px/;

  it("says which styles have values over its limit, and lowers them on the icon only", async () => {
    await show(<Editor tool="iconFx" start={defaultMassFxOptions()} />);
    await openStyles();
    expect(row("Gold bevel").textContent).not.toMatch(LOWERED);
    expect(row("Neon outline").textContent).toMatch(LOWERED);
    const before = copy(stored);
    await click(button("Apply", row("Neon outline")));
    expect(latest.present.style).toEqual(styleOf(stroke(4), glow(50)));
    expect(stored).toEqual(before);
    expect(called("menu_maker_style_save")).toHaveLength(0);
  });

  it("has no such note in Mass FX, which takes the style as it is", async () => {
    await show(<Editor tool="massFx" start={defaultMassFxOptions()} />);
    await openStyles();
    expect(dialog()?.textContent).not.toMatch(LOWERED);
    await click(button("Apply", row("Neon outline")));
    expect(latest.present.style).toEqual(styleOf(stroke(4), glow(120)));
  });

  it("saves a style that Mass FX can apply", async () => {
    const look = styleOf(stroke(12));
    await show(<Editor tool="iconFx" start={{ ...defaultMassFxOptions(), style: look }} />);
    await openStyles();
    await saveAs("From an icon");
    await endSession();
    await show(<Editor tool="massFx" start={defaultMassFxOptions()} />);
    await openStyles();
    await click(button("Apply", row("From an icon")));
    expect(latest.present.style).toEqual(look);
  });
});
