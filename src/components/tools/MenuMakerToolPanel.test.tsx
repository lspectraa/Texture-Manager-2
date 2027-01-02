/**
 * @vitest-environment jsdom
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMenuMakerMock } from "../../dev/menuMakerMock";
import { MASS_FX_STYLE_DEFAULTS } from "../../domain/massFx";
import type {
  MenuMakerGenerateReport,
  MenuMakerGenerateRequest,
  MenuMakerProject,
} from "../../domain/menuMaker";
import { useMenuMakerLeaveGuard } from "../../hooks/useMenuMakerLeaveGuard";
import { useMenuMakerSession } from "../../hooks/useMenuMakerSession";
import { initAppI18n } from "../../i18n";
import { MENU_MAKER_LAST_PROJECT_KEY } from "../../services/menuMakerLastProject";
import type { WindowClose } from "../../services/tauriWindowControls";
import { MenuMakerToolPanel } from "./MenuMakerToolPanel";
import { forgetMenuMakerFonts } from "./menuMaker/Inspector";
import { forgetMenuMakerThumbs } from "./menuMaker/thumbs";
import { MenuMakerLeavePrompt } from "./menuMaker/UnsavedChanges";

/**
 * The screen runs here as it does in the desktop app: through the real command wrappers, with
 * Tauri's `invoke` answered by the stand-in engine of `src/dev/menuMakerMock` (the app's own
 * catalog, symbols and presets, a sample project, and the engine's rules for what a button
 * gets). Every command and its arguments are kept in `engine.calls`.
 */
type Call = { command: string; args: Record<string, unknown> | undefined };

const engine = vi.hoisted(() => ({
  calls: [] as { command: string; args: Record<string, unknown> | undefined }[],
  invoke: null as null | ((command: string, args?: Record<string, unknown>) => Promise<unknown>),
  /** The run, when a test stands in for it. */
  generate: null as null | ((request: unknown) => Promise<unknown>),
  listeners: new Map<string, (event: { payload: unknown }) => void>(),
  opened: [] as string[],
  folder: "/home/you/Packs/Neon" as string | null,
  /** What the file dialog for pictures answers. */
  pictures: ["/home/you/Pictures/ring.svg"] as string[],
}));

vi.mock("@tauri-apps/api/core", async (original) => ({
  ...(await original<typeof import("@tauri-apps/api/core")>()),
  invoke: async (command: string, args?: Record<string, unknown>) => {
    engine.calls.push({ command, args });
    if (command === "menu_maker_generate") {
      if (!engine.generate) {
        throw new Error("no run was set up for this test");
      }
      return engine.generate(args?.request);
    }
    if (command.startsWith("menu_maker_") && engine.invoke) {
      return engine.invoke(command, args);
    }
    return null;
  },
}));

vi.mock("@tauri-apps/api/event", async (original) => ({
  ...(await original<typeof import("@tauri-apps/api/event")>()),
  listen: async (event: string, handler: (event: { payload: unknown }) => void) => {
    engine.listeners.set(event, handler);
    return () => {
      engine.listeners.delete(event);
    };
  },
}));

vi.mock("../../services/tauriPicker", async (original) => ({
  ...(await original<typeof import("../../services/tauriPicker")>()),
  pickUserFolder: vi.fn(async () => engine.folder),
  pickUserSaveFile: vi.fn(async () => ({ path: "/home/you/Documents/neon-glow.json", needsCommit: false })),
}));

vi.mock("@tauri-apps/plugin-dialog", async (original) => ({
  ...(await original<typeof import("@tauri-apps/plugin-dialog")>()),
  open: vi.fn(async () => engine.pictures),
}));

vi.mock("../../services/tauriSettings", async (original) => ({
  ...(await original<typeof import("../../services/tauriSettings")>()),
  openPathInOs: vi.fn(async (path: string) => {
    engine.opened.push(path);
  }),
}));

// The whole screen and the engine behind it: slower than a unit test on a busy machine.
vi.setConfig({ testTimeout: 30_000 });

let root: Root | null = null;
let container: HTMLDivElement | null = null;

// ---- Reaching into the screen ------------------------------------------------------------------

function one<T extends Element = HTMLElement>(selector: string, scope: ParentNode = document): T {
  const node = scope.querySelector<T>(selector);
  if (!node) {
    throw new Error(`nothing matches ${selector}`);
  }
  return node;
}

const all = <T extends Element = HTMLElement>(selector: string, scope: ParentNode = document): T[] => [
  ...scope.querySelectorAll<T>(selector),
];

const text = (node: Element | null | undefined): string => (node?.textContent ?? "").replace(/\s+/g, " ").trim();

/** A button by what it says or by its accessible name. */
function button(name: string | RegExp, scope: ParentNode = document): HTMLButtonElement {
  const matches = (value: string | null): boolean =>
    value !== null && (typeof name === "string" ? value.trim() === name : name.test(value.trim()));
  const found = all<HTMLButtonElement>("button", scope).find(
    (node) => matches(text(node)) || matches(node.getAttribute("aria-label")),
  );
  if (!found) {
    throw new Error(`no button ${String(name)}`);
  }
  return found;
}

async function click(node: Element, init: MouseEventInit = {}): Promise<void> {
  await act(async () => {
    node.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ...init }));
  });
}

async function type(input: HTMLInputElement | HTMLTextAreaElement, value: string): Promise<void> {
  const prototype = input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(prototype, "value")?.set;
  await act(async () => {
    setter?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

/** Waits, letting the engine answer and the screen draw, until `check` holds. */
async function until(what: string, check: () => unknown, timeout = 6000): Promise<void> {
  const end = Date.now() + timeout;
  for (;;) {
    let problem: unknown = null;
    try {
      if (check()) {
        return;
      }
    } catch (error) {
      problem = error;
    }
    if (Date.now() > end) {
      throw new Error(`waited in vain for ${what}${problem ? ` (${String(problem)})` : ""}`);
    }
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 15));
    });
  }
}

const screen = (): HTMLElement => one('[data-testid="menu-maker"]');
const scopeTitle = (): string => text(one('[data-testid="menu-maker-scope-title"]'));
const scopeRow = (key: string): HTMLElement => one(`.tm-mm-tree [data-scope="${key}"]`);
const tiles = (): string[] => all(".tm-mm-tile").map((node) => node.getAttribute("data-button") ?? "");
const tile = (name: string): HTMLElement => one(`.tm-mm-tile[data-button="${name}"]`);
const setting = (path: string): HTMLElement => one(`.tm-mm-inspector [data-setting="${path}"]`);
const provenance = (path: string): string | null => setting(path).getAttribute("data-provenance");
const fxRow = (slot: string): HTMLElement => one(`.tm-mm-inspector [data-fx-slot="${slot}"]`);
const fxBox = (slot: string): HTMLInputElement => one<HTMLInputElement>('input[type="checkbox"]', fxRow(slot));
const dialog = (name: string): HTMLElement => one(`[data-menu-maker-dialog="${name}"]`);
const hasDialog = (name: string): boolean => document.querySelector(`[data-menu-maker-dialog="${name}"]`) !== null;

async function openTab(name: "template" | "symbol" | "label" | "menuFx"): Promise<void> {
  await click(one(`#tm-mm-inspector-tab-${name}`));
}

async function fxTarget(target: "template" | "symbol"): Promise<void> {
  const option = all<HTMLElement>('.tm-mm-fx-top [role="radio"]').find((node) =>
    text(node).toLowerCase().startsWith(target),
  );
  if (!option) {
    throw new Error(`no Menu FX part ${target}`);
  }
  await click(option);
  await until(`the ${target} stack`, () => one(".tm-mm-fx").getAttribute("data-fx-target") === target);
}

/** The row of the tree, then the button in the grid: the inspector edits that button. */
async function pickButton(family: string, name: string): Promise<void> {
  await click(scopeRow(`family:${family}`));
  await until(`the buttons of ${family}`, () => tiles().includes(name));
  await click(tile(name));
  await until(`${name} in the inspector`, () => scopeTitle() === name.replace(/\.png$/, ""));
}

/** The field with the value of the slider in a setting's row. */
const sliderField = (path: string): HTMLInputElement =>
  one<HTMLInputElement>(".tm-sld-val input", setting(path));

/** Types a number into the slider of a setting, as the user does in the field beside it. */
async function slide(path: string, value: number): Promise<void> {
  const field = sliderField(path);
  await act(async () => {
    field.focus();
  });
  await type(field, String(value));
  await act(async () => {
    field.blur();
  });
}

/** One slider of a setting that has several (an offset, an outline), by its label. */
function partSlider(path: string, label: string): HTMLElement {
  const found = all(".tm-fx-sld", setting(path)).find((node) => text(one(".tm-sld-lab", node)) === label);
  if (!found) {
    throw new Error(`${path} has no slider ${label}`);
  }
  return found;
}
const numberIn = (slider: HTMLElement): HTMLInputElement => one<HTMLInputElement>('input[type="number"]', slider);

/** Asserts that a slider says "Mixed" and shows no number, neither in its field nor to a screen reader. */
function expectMixedSlider(slider: HTMLElement): void {
  expect(slider.classList).toContain("is-mixed");
  expect(numberIn(slider).value).toBe("");
  expect(numberIn(slider).placeholder).toBe("Mixed");
  expect(one('input[type="range"]', slider).getAttribute("aria-valuetext")).toBe("Mixed");
  expect(slider.querySelector(".tm-fx-unit")).toBeNull();
}

/** The colored slider of one of a template's colors, and its range. */
const hsvSlider = (path: string): HTMLElement => one(".tm-sld-hsv", setting(path));
const hsvRange = (path: string): HTMLInputElement => one<HTMLInputElement>('input[type="range"]', hsvSlider(path));
/** The colors along its track, and the one of its thumb. */
const hsvTrack = (path: string): string[] =>
  hsvSlider(path).style.getPropertyValue("--hsv-track").match(/rgb\([^)]*\)/g) ?? [];
const hsvThumb = (path: string): string => hsvSlider(path).style.getPropertyValue("--hsv-thumb");

/** Asserts that a colored slider says "Mixed" and shows no number, but still its colors. */
function expectMixedHsv(path: string): void {
  expect(hsvSlider(path).classList).toContain("is-mixed");
  expect(sliderField(path).value).toBe("Mixed");
  expect(hsvRange(path).getAttribute("aria-valuetext")).toBe("Mixed");
  expect(hsvTrack(path)).toHaveLength(13);
}

/** Picks several buttons of a family: the inspector edits them together. */
async function pickButtons(family: string, [first, ...others]: string[]): Promise<void> {
  await pickButton(family, first);
  for (const name of others) {
    await click(tile(name), { ctrlKey: true });
  }
  await until("the buttons together", () => scopeTitle() === `${others.length + 1} buttons`);
}

const selectLabel = (path: string): string => text(one(".tm-app-select-trigger .tm-app-select-label", setting(path)));
/** The options of a setting's select, which is open. */
const selectOptions = (): HTMLButtonElement[] => all<HTMLButtonElement>('.tm-app-select-menu [role="option"]');

/** Opens the select of a setting and chooses an option by its label. */
async function choose(path: string, label: string): Promise<void> {
  await click(one(".tm-app-select-trigger", setting(path)));
  const option = selectOptions().find((node) => text(node) === label);
  if (!option) {
    throw new Error(`${path} has no option ${label}`);
  }
  await click(option);
}

const swatchHex = (path: string): string => text(one(".tm-cp-trigger-hex", setting(path)));

/** Opens the color picker of a setting, types a hex into its field and closes it again. */
async function pickColor(path: string, hex: string): Promise<void> {
  await click(one(".tm-cp-trigger", setting(path)));
  await until("the color picker", () => document.querySelector(".tm-cp-hex-input"));
  const field = one<HTMLInputElement>(".tm-cp-hex-input");
  await type(field, hex);
  await act(async () => {
    field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  });
  await click(one(".tm-cp-trigger", setting(path)));
  await until("the picker to close", () => document.querySelector(".tm-cp-hex-input") === null);
}

const callsOf = (command: string): Call[] => engine.calls.filter((call) => call.command === command);
const lastCall = (command: string): Call => {
  const asked = callsOf(command);
  const found = asked[asked.length - 1];
  if (!found) {
    throw new Error(`${command} was never asked`);
  }
  return found;
};

/**
 * The project as the engine last got it. A change goes to the engine a moment after it is made,
 * and the grid says "updating…" until the engine has answered for it.
 */
async function projectSent(): Promise<MenuMakerProject> {
  await until("the engine's answer", () => !text(one(".tm-mm-stage-count")).includes("updating"));
  return lastCall("menu_maker_resolve").args?.project as MenuMakerProject;
}

/** The app's window: a close asks whoever listens, as the X of the title bar does. */
const appWindow = {
  listeners: new Set<() => void>(),
  destroyed: 0,
  control: {
    onCloseRequested: async (handler) => {
      appWindow.listeners.add(handler);
      return () => appWindow.listeners.delete(handler);
    },
    destroy: async () => {
      appWindow.destroyed += 1;
    },
  } satisfies WindowClose,
};

async function closeWindow(): Promise<void> {
  expect(appWindow.listeners.size).toBe(1);
  await act(async () => {
    for (const listener of appWindow.listeners) {
      listener();
    }
  });
}

/** What `App.tsx` does for Menu Maker: it keeps the open menu while another tool is on screen. */
function Shell({ tool }: { tool: "menuMaker" | "other" }) {
  const session = useMenuMakerSession();
  const guard = useMenuMakerLeaveGuard(session, appWindow.control);
  return (
    <>
      {tool === "menuMaker" ? (
        <MenuMakerToolPanel session={session} geometryDashFound />
      ) : (
        <p data-testid="other-tool" />
      )}
      <MenuMakerLeavePrompt guard={guard} />
    </>
  );
}

async function showTool(tool: "menuMaker" | "other"): Promise<void> {
  await act(async () => {
    root?.render(<Shell tool={tool} />);
  });
}

async function render(lastProject: string | null = "sample-aqua"): Promise<void> {
  if (lastProject) {
    window.localStorage.setItem(MENU_MAKER_LAST_PROJECT_KEY, lastProject);
  }
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await showTool("menuMaker");
  await until("the screen", () => screen().getAttribute("data-status") === "ready");
  if (lastProject) {
    await until("the buttons", () => tiles().length > 0);
  }
}

beforeEach(async () => {
  await initAppI18n("en");
  // jsdom lays nothing out and has no scrolling.
  Element.prototype.scrollIntoView = () => undefined;
  // The desktop app: the commands go through Tauri's `invoke`.
  (window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = {};
  window.localStorage.clear();
  const standIn = createMenuMakerMock();
  engine.calls.length = 0;
  engine.invoke = standIn.invoke;
  engine.generate = null;
  engine.listeners.clear();
  engine.opened.length = 0;
  engine.folder = "/home/you/Packs/Neon";
  appWindow.listeners.clear();
  appWindow.destroyed = 0;
});

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  root = null;
  container?.remove();
  container = null;
  delete (window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
  forgetMenuMakerThumbs();
  forgetMenuMakerFonts();
});

// ---- Projects ----------------------------------------------------------------------------------

describe("Menu Maker: projects", () => {
  it("starts on its own screen and opens the project picked in Projects", async () => {
    await render(null);
    expect(text(screen())).toContain("Make your own menu buttons");
    expect(document.querySelector(".tm-mm-body")).toBeNull();

    await click(button("Start a Project"));
    const projects = dialog("projects");
    await click(button("Open", one('[role="tablist"]', projects)));
    await until("the saved projects", () => projects.querySelector('[data-project="sample-aqua"]'));
    expect(all("[data-project]", projects).map((node) => node.getAttribute("data-project"))).toEqual([
      "sample-aqua",
      "sample-blank",
    ]);
    await click(button("Open", one('[data-project="sample-aqua"]', projects)));

    await until("the project", () => tiles().length > 0);
    expect(hasDialog("projects")).toBe(false);
    expect(lastCall("menu_maker_load_project").args).toEqual({ kind: "project", id: "sample-aqua" });
    expect(one<HTMLInputElement>(".tm-mm-name input").value).toBe("Aqua Menu");
    // The next visit comes back to it.
    expect(window.localStorage.getItem(MENU_MAKER_LAST_PROJECT_KEY)).toBe("sample-aqua");
  });

  it("makes a new project from a folder, with the sheets found in it", async () => {
    await render(null);
    await click(button("Start a Project"));
    const projects = dialog("projects");
    await type(one<HTMLInputElement>('input[placeholder="My menu"]', projects), "Neon Menu");
    // The game's install is known here, so it is the source offered first.
    await until("the game's sheets", () => /9 menu sheets found \(SD, HD, UHD\)/.test(text(projects)));

    await click(one('input[type="radio"]', all("label.tm-chk--radio", projects)[2]));
    await until("the pack's sheets", () => /9 menu sheets found \(HD, UHD\)/.test(text(projects)));
    expect(lastCall("menu_maker_describe_source").args).toEqual({
      source: { kind: "folder", path: "/home/you/Packs/Neon" },
    });

    await click(button("Create Project", projects));
    await until("the new project", () => tiles().length > 0);
    expect(lastCall("menu_maker_new_project").args).toEqual({ name: "Neon Menu" });
    const made = await projectSent();
    expect(made.name).toBe("Neon Menu");
    expect(made.source).toEqual({ kind: "folder", path: "/home/you/Packs/Neon" });
    // It is kept only when the user saves it.
    expect(callsOf("menu_maker_save_project")).toHaveLength(0);
    expect(button("Save").disabled).toBe(false);
    await click(button("Save"));
    await until("the save", () => callsOf("menu_maker_save_project").length === 1);
    expect((lastCall("menu_maker_save_project").args as { kind: string }).kind).toBe("project");
  });

  it("saves the changes of a project, and deletes a project after asking", async () => {
    await render();
    const save = button("Save");
    expect(save.disabled).toBe(true);

    await type(one<HTMLInputElement>(".tm-mm-name input"), "Aqua Menu 2");
    expect(save.disabled).toBe(false);
    expect(document.querySelector(".tm-mm-dirty")).not.toBeNull();
    await click(save);
    await until("the save", () => callsOf("menu_maker_save_project").length > 0 && button("Save").disabled);
    const saved = lastCall("menu_maker_save_project").args as { project: MenuMakerProject };
    expect(saved.project.name).toBe("Aqua Menu 2");
    expect(document.querySelector(".tm-mm-dirty")).toBeNull();

    await click(button("Projects"));
    const projects = dialog("projects");
    await until("the saved projects", () => projects.querySelector('[data-project="sample-blank"]'));
    const row = one('[data-project="sample-blank"]', projects);
    await click(button("Delete “Untitled test”", row));
    expect(callsOf("menu_maker_delete_project")).toHaveLength(0);
    await click(button("Delete", row));
    await until("the list without it", () => projects.querySelector('[data-project="sample-blank"]') === null);
    expect(lastCall("menu_maker_delete_project").args).toEqual({ kind: "project", id: "sample-blank" });
  });
});

describe("Menu Maker: leaving with unsaved changes", () => {
  const nameField = (): HTMLInputElement => one<HTMLInputElement>(".tm-mm-name input");

  it("keeps the changes and the undo steps while another tool is open", async () => {
    await render();
    await type(nameField(), "Aqua Menu 2");
    await pickButton("main", "GJ_playBtn_001.png");
    await openTab("symbol");
    await click(button("Symbol: Reset", setting("symbol.ref")));
    const before = await projectSent();
    expect(before.buttons["GJ_playBtn_001.png"]?.symbol?.ref).toBeUndefined();

    await showTool("other");
    expect(document.querySelector('[data-testid="menu-maker"]')).toBeNull();
    // Nothing is lost, so nothing is asked.
    expect(hasDialog("unsaved")).toBe(false);

    await showTool("menuMaker");
    await until("the buttons again", () => tiles().length > 0);
    expect(nameField().value).toBe("Aqua Menu 2");
    expect(await projectSent()).toEqual(before);
    expect(button("Save").disabled).toBe(false);
    // The copy on disk was read once, at the start, and did not take the place of the open menu.
    expect(callsOf("menu_maker_load_project")).toHaveLength(1);

    await click(button("Undo"));
    expect((await projectSent()).buttons["GJ_playBtn_001.png"]?.symbol?.ref).toBe("lucide:play");
    await click(button("Undo"));
    expect(nameField().value).toBe("Aqua Menu");
    expect(button("Save").disabled).toBe(true);
  });

  it("asks before the window closes, from Menu Maker and from another tool", async () => {
    await render();
    // Nothing to lose: the window closes without the page having a say.
    expect(appWindow.listeners.size).toBe(0);
    await type(nameField(), "Aqua Menu 2");

    await closeWindow();
    expect(text(dialog("unsaved"))).toContain("“Aqua Menu 2” has changes that are not saved.");
    await click(button("Cancel", dialog("unsaved")));
    expect(hasDialog("unsaved")).toBe(false);
    expect(appWindow.destroyed).toBe(0);
    expect(nameField().value).toBe("Aqua Menu 2");

    await showTool("other");
    await closeWindow();
    await click(button("Save and Continue", dialog("unsaved")));
    await until("the window to close", () => appWindow.destroyed === 1);
    const saved = lastCall("menu_maker_save_project").args as { kind: string; project: MenuMakerProject };
    expect(saved.kind).toBe("project");
    expect(saved.project.name).toBe("Aqua Menu 2");
  });

  it("asks about a picture of the library whose changes are not saved", async () => {
    await render();
    await click(button("Library"));
    await until("the templates", () => dialog("library").querySelector('[data-asset="tpl-aqua-circle"]'));
    await click(one('[data-asset="tpl-aqua-circle"]', dialog("library")));
    expect(appWindow.listeners.size).toBe(0);
    await type(one<HTMLInputElement>(".tm-mm-asset-detail input", dialog("library")), "Aqua ring");

    await closeWindow();
    expect(text(dialog("unsaved"))).toContain("“Aqua ring” has changes that are not saved.");
    await click(button("Save and Continue", dialog("unsaved")));
    await until("the window to close", () => appWindow.destroyed === 1);
    expect(lastCall("menu_maker_library_update").args).toMatchObject({
      id: "tpl-aqua-circle",
      update: { name: "Aqua ring" },
    });
    // The menu had no changes: it is not written again.
    expect(callsOf("menu_maker_save_project")).toHaveLength(0);
  });
});

describe("Menu Maker: presets", () => {
  it("applies a preset to the open project, and deletes one after asking", async () => {
    await render();
    await click(button("Projects"));
    const projects = dialog("projects");
    await click(button("Presets", one('[role="tablist"]', projects)));
    await until("the presets", () => projects.querySelector('[data-project="preset-aqua"]'));
    const row = (): HTMLElement => one('[data-project="preset-aqua"]', projects);

    await click(button("Apply", row()));
    await until("the preset on the project", () => callsOf("menu_maker_apply_preset").length === 1);
    const applied = lastCall("menu_maker_apply_preset").args as { project: MenuMakerProject; presetId: string };
    expect(applied.presetId).toBe("preset-aqua");
    expect(applied.project.id).toBe("sample-aqua");

    await click(button("Projects"));
    const again = dialog("projects");
    await click(button("Presets", one('[role="tablist"]', again)));
    await until("the presets", () => again.querySelector('[data-project="preset-aqua"]'));
    const preset = one('[data-project="preset-aqua"]', again);
    await click(button("Delete “Aqua with ink outlines”", preset));
    await click(button("Delete", preset));
    // The list is read again once the engine has deleted it.
    await until("the list without it", () => again.querySelector('[data-project="preset-aqua"]') === null);
    expect(lastCall("menu_maker_delete_project").args).toEqual({ kind: "preset", id: "preset-aqua" });
  });
});

// ---- The tree and the grid ----------------------------------------------------------------------

describe("Menu Maker: scopes", () => {
  it("lists Global, the user's groups and the families, with what each scope sets", async () => {
    await render();
    const rows = all(".tm-mm-tree [data-scope]").map((node) => node.getAttribute("data-scope"));
    expect(rows[0]).toBe("global");
    expect(rows).toContain("group:group-1");
    expect(rows.filter((key) => key?.startsWith("family:"))).toHaveLength(13);
    // Kinds are under their family, shown when it is opened.
    expect(rows.some((key) => key?.startsWith("kind:"))).toBe(false);

    expect(text(one(".tm-mm-tree-name", scopeRow("global")))).toBe("All Buttons");
    expect(text(scopeRow("global"))).toContain("732");
    expect(text(one(".tm-mm-tree-name", scopeRow("group:group-1")))).toBe("Danger buttons");
    expect(text(scopeRow("group:group-1"))).toMatch(/4\s*6$/);
    expect(scopeTitle()).toBe("All Buttons");
    expect(tiles()).toHaveLength(60);
    expect(text(one(".tm-mm-stage-count"))).toContain("732 buttons");
  });

  it("shows the buttons of the row chosen in the tree and edits that scope", async () => {
    await render();
    await click(scopeRow("family:main"));
    await until("the main menu's buttons", () => tiles().length === 22);
    expect(scopeTitle()).toBe("Main Menu");
    expect(text(one(".tm-mm-inspector-head"))).toContain("Reaches 22 buttons");
    expect(scopeRow("family:main").getAttribute("aria-current")).toBe("true");

    await click(button("Show the kinds of Round"));
    await click(scopeRow("kind:round.symbol"));
    await until("the circles", () => scopeTitle() === "Circle with a symbol");
    expect(text(one(".tm-mm-stage-count"))).toContain("60 buttons");

    await click(scopeRow("group:group-1"));
    await until("the group", () => tiles().length === 6);
    expect(scopeTitle()).toBe("Danger buttons");
    expect(tiles()).toContain("GJ_deleteBtn_001.png");
  });

  it("finds buttons by name", async () => {
    await render();
    await type(one<HTMLInputElement>(".tm-mm-tree input"), "garage");
    await until("the matches", () => all(".tm-mm-tree [data-button]").length > 0);
    const found = all(".tm-mm-tree [data-button]").map((node) => node.getAttribute("data-button"));
    expect(found).toContain("GJ_garageBtn_001.png");
    await click(one('.tm-mm-tree [data-button="GJ_garageBtn_001.png"]'));
    await until("the button in the inspector", () => scopeTitle() === "GJ_garageBtn_001");
  });

  /** Whether the strip under the grid has the pictures of the picked button: before, and after. */
  const hasBeforeAndAfter = (): boolean => {
    const [before, after] = all(".tm-mm-focus figure");
    return before.querySelector("img") !== null && after.querySelector("img") !== null;
  };

  it("shows a button found by search wherever it is in its kind, with its before and after", async () => {
    await render();
    // A kind with more buttons than a page of the grid holds: its last button is not on the first.
    await click(button("Show the kinds of Editor"));
    const kinds = all('.tm-mm-tree [data-scope^="kind:editor."]');
    const big = kinds.find((node) => Number(text(node).match(/(\d+)$/)?.[1]) > 60);
    await click(big as HTMLElement);
    await until("a full page", () => tiles().length === 60);
    const firstPage = tiles();
    await click(button("Next page"));
    await until("the next page", () => tiles().length > 0 && !tiles().includes(firstPage[0]));
    const wanted = tiles()[tiles().length - 1];

    await click(scopeRow("family:main"));
    await until("the main menu", () => scopeTitle() === "Main Menu");
    await type(one<HTMLInputElement>(".tm-mm-tree input"), wanted.replace(/\.png$/, ""));
    await until("the match", () => document.querySelector(`.tm-mm-tree [data-button="${wanted}"]`));
    await click(one(`.tm-mm-tree [data-button="${wanted}"]`));

    await until("its page", () => tiles().includes(wanted));
    expect(tiles()).not.toContain(firstPage[0]);
    expect(tile(wanted).getAttribute("aria-pressed")).toBe("true");
    await until("its before and after", hasBeforeAndAfter);
  });

  it("keeps the before and after of a picked button while the grid is on another page", async () => {
    await render();
    await click(scopeRow("family:round"));
    await until("a full page", () => tiles().length === 60);
    const first = tiles()[0];
    await click(button("Next page"));
    await until("the next page", () => tiles().length > 0 && !tiles().includes(first));
    // One that is drawn anew: for a button that is kept, the original stands in for the result.
    const picked = one(".tm-mm-tile:not(.is-kept)").getAttribute("data-button") as string;
    await click(tile(picked));
    await until("its before and after", hasBeforeAndAfter);

    await click(button("Previous page"));
    // The pictures of the page that was left are dropped once those of this one are there.
    await until("the pictures of the first page", () => tile(first).querySelector(".tm-mm-tile-art img"));
    await projectSent();
    expect(tiles()).not.toContain(picked);
    expect(scopeTitle()).toBe(picked.replace(/\.png$/, ""));
    expect(hasBeforeAndAfter()).toBe(true);
  });

  it("drops a filter that hides the button found by search", async () => {
    await render();
    await click(scopeRow("family:main"));
    await until("the main menu", () => tiles().length === 22);
    const filter = (name: string): HTMLElement =>
      all('.tm-mm-stage-bar [role="radio"]').find((node) => text(node) === name) as HTMLElement;
    await click(filter("Changed"));
    await until("the changed buttons", () => tiles().length < 22);
    expect(tiles()).not.toContain("GJ_creatorBtn_001.png");

    await type(one<HTMLInputElement>(".tm-mm-tree input"), "GJ_creatorBtn_001");
    await until("the match", () => document.querySelector('.tm-mm-tree [data-button="GJ_creatorBtn_001.png"]'));
    await click(one('.tm-mm-tree [data-button="GJ_creatorBtn_001.png"]'));
    await until("the button in the grid", () => tiles().includes("GJ_creatorBtn_001.png"));
    expect(filter("All").getAttribute("aria-checked")).toBe("true");
    await until("its before and after", hasBeforeAndAfter);
  });

  it("edits one button, or several at once, picked in the grid", async () => {
    await render();
    await click(scopeRow("family:main"));
    await until("the main menu's buttons", () => tiles().length === 22);

    await click(tile("GJ_playBtn_001.png"));
    expect(scopeTitle()).toBe("GJ_playBtn_001");
    expect(tile("GJ_playBtn_001.png").getAttribute("aria-pressed")).toBe("true");
    // The grid still lists the family.
    expect(tiles()).toHaveLength(22);

    await click(tile("GJ_garageBtn_001.png"), { ctrlKey: true });
    await click(tile("GJ_creatorBtn_001.png"), { ctrlKey: true });
    expect(scopeTitle()).toBe("3 buttons");
    expect(text(one(".tm-mm-selbar"))).toContain("3 buttons selected");

    // What the three do not share says so, and one edit reaches all of them.
    await openTab("symbol");
    expect(provenance("symbol.ref")).toBe("mixed");
    await click(button("Symbol: No Symbol", setting("symbol.ref")));
    expect(provenance("symbol.ref")).toBe("none");
    const sent = (await projectSent());
    for (const name of ["GJ_playBtn_001.png", "GJ_garageBtn_001.png", "GJ_creatorBtn_001.png"]) {
      expect(sent.buttons[name]?.symbol?.ref).toEqual({ none: true });
    }

    await click(button("Clear Selection"));
    expect(scopeTitle()).toBe("Main Menu");
  });

  it("makes a group of the selected buttons, which then has settings of its own", async () => {
    await render();
    await click(scopeRow("family:main"));
    await until("the main menu's buttons", () => tiles().length === 22);
    await click(tile("GJ_playBtn_001.png"));
    await click(tile("GJ_garageBtn_001.png"), { ctrlKey: true });
    await click(button("Group…"));

    const group = dialog("group");
    await type(one<HTMLInputElement>('input[placeholder="My group"]', group), "Big two");
    await click(button("Create Group", group));
    expect(hasDialog("group")).toBe(false);

    const made = (await projectSent()).groups[0];
    expect(made.name).toBe("Big two");
    expect(made.members).toEqual(["GJ_playBtn_001.png", "GJ_garageBtn_001.png"]);
    // A new group is the strongest: it is on top of the list.
    const groups = all('.tm-mm-tree [data-scope^="group:"]').map((node) => text(one(".tm-mm-tree-name", node)));
    expect(groups).toEqual(["Big two", "Danger buttons"]);
    expect(scopeTitle()).toBe("Big two");
    expect(tiles()).toEqual(["GJ_garageBtn_001.png", "GJ_playBtn_001.png"]);
  });
});

// ---- Settings and where they come from -----------------------------------------------------------

describe("Menu Maker: settings of a scope", () => {
  it("says for each setting whether it is set here, inherited, or none, and resets it", async () => {
    await render();
    await pickButton("main", "GJ_playBtn_001.png");
    await openTab("symbol");

    // The sample project gives this button its own symbol; its set comes from nowhere.
    expect(provenance("symbol.ref")).toBe("set");
    expect(text(setting("symbol.ref"))).toContain("Set here");
    expect(provenance("symbol.set")).toBe("inherit");
    expect(text(setting("symbol.set"))).toContain("From Default");

    await click(button("Symbol: Reset", setting("symbol.ref")));
    expect(provenance("symbol.ref")).toBe("inherit");
    // The engine's last answer is from before the reset. The row does not pass it on as
    // "from this button": it waits for the new one.
    expect(text(setting("symbol.ref"))).toContain("updating");
    expect(text(setting("symbol.ref"))).not.toContain("this button");
    expect((await projectSent()).buttons["GJ_playBtn_001.png"]?.symbol?.ref).toBeUndefined();
    await until("the preset symbol", () => /Preset: play/.test(text(setting("symbol.ref"))));
    expect(text(setting("symbol.ref"))).not.toContain("updating");

    await click(button("Symbol: No Symbol", setting("symbol.ref")));
    expect(provenance("symbol.ref")).toBe("none");
    expect(text(setting("symbol.ref"))).toContain("None, set here");
    expect((await projectSent()).buttons["GJ_playBtn_001.png"]?.symbol?.ref).toEqual({ none: true });

    await click(button("Use Preset", setting("symbol.ref")));
    expect(provenance("symbol.ref")).toBe("set");
    expect((await projectSent()).buttons["GJ_playBtn_001.png"]?.symbol?.ref).toBe("preset");
  });

  it("names the scope an inherited setting comes from, and goes there", async () => {
    await render();
    await click(button("Show the kinds of Round"));
    await click(scopeRow("kind:round.toggle"));
    await until("the toggles", () => scopeTitle() === "Circle toggle");
    await openTab("symbol");
    // The kind sets the symbol set for its buttons.
    expect(provenance("symbol.set")).toBe("set");

    await click(one(".tm-mm-tile"));
    await until("one toggle", () => /^Reaches 1 button/.test(text(one(".tm-mm-inspector-head p"))));
    expect(provenance("symbol.set")).toBe("inherit");
    const origin = button("From kind Circle toggle", setting("symbol.set"));
    await click(origin);
    expect(scopeTitle()).toBe("Circle toggle");
  });

  it("tells a parent scope how many buttons a stronger scope decides for, and selects them", async () => {
    await render();
    const circle = setting("template.shapes.circle");
    expect(circle.getAttribute("data-provenance")).toBe("set");
    const stronger = button("6 buttons get this from a stronger scope", circle);
    await click(stronger);
    // The danger group's circles and the button with a template of its own.
    await until("the selection", () => scopeTitle() === "6 buttons");
    expect(text(one(".tm-mm-selbar"))).toContain("6 buttons selected");
  });

  it("writes a change into the layer of the scope on screen, one state on request", async () => {
    await render();
    await click(button("Show the kinds of Round"));
    await click(scopeRow("kind:round.symbol"));
    await until("the circles", () => scopeTitle() === "Circle with a symbol");
    await openTab("label");

    const italic = (): HTMLInputElement => one<HTMLInputElement>('input[type="checkbox"]', setting("label.italic"));
    expect(provenance("label.italic")).toBe("inherit");
    await click(italic());
    expect(provenance("label.italic")).toBe("set");
    expect((await projectSent()).kinds["round.symbol"]?.label?.italic).toBe(true);
    // The tree counts it.
    expect(text(scopeRow("kind:round.symbol"))).toMatch(/^Circle with a symbol\s*1/);

    // At the global scope, for the disabled buttons only.
    await click(scopeRow("global"));
    await until("every button", () => scopeTitle() === "All Buttons");
    await openTab("label");
    const states = all<HTMLElement>('.tm-mm-inspector-head [role="radio"]');
    expect(states.map(text)).toEqual(["Any State", "Normal", "On", "Off", "Disabled", "Mod"]);
    await click(states[4]);
    expect(provenance("label.italic")).toBe("inherit");
    await click(italic());
    expect(provenance("label.italic")).toBe("set");
    const sent = await projectSent();
    expect(sent.global.states?.disabled?.label?.italic).toBe(true);
    expect(sent.global.label?.italic).toBeUndefined();
    // The kind's own setting is untouched.
    expect(sent.kinds["round.symbol"]?.label?.italic).toBe(true);
  });

  it("sets a button's text as it is typed, and inherits again when the field is emptied", async () => {
    await render();
    await pickButton("main", "GJ_dailyBtn_001.png");
    await openTab("label");
    const field = (): HTMLTextAreaElement => one<HTMLTextAreaElement>("textarea", setting("label.text"));
    // The catalog's own word for the button.
    expect(field().value).toBe("Daily");
    expect(provenance("label.text")).toBe("inherit");

    await type(field(), "Today");
    expect(provenance("label.text")).toBe("set");
    expect((await projectSent()).buttons["GJ_dailyBtn_001.png"]?.label?.text).toBe("Today");

    await type(field(), "");
    expect(provenance("label.text")).toBe("inherit");
    expect((await projectSent()).buttons["GJ_dailyBtn_001.png"]).toBeUndefined();
    expect(field().value).toBe("Daily");
  });

  it("warns about a font that is not installed", async () => {
    await render();
    await pickButton("main", "GJ_dailyBtn_001.png");
    await openTab("label");
    await until("the fonts", () => /is not installed on this computer/.test(text(setting("label.font"))));
    expect(text(setting("label.font"))).toContain("Pusab");

    await click(button("Choose…", setting("label.font")));
    const fonts = dialog("fonts");
    await until("the font list", () => fonts.querySelector('[data-font="DejaVu Sans"]'));
    await click(one('[data-font="DejaVu Sans"]', fonts));
    expect(hasDialog("fonts")).toBe(false);
    expect(provenance("label.font")).toBe("set");
    expect((await projectSent()).buttons["GJ_dailyBtn_001.png"]?.label?.font).toBe("DejaVu Sans");
  });

  it("undoes and redoes a change, also with the keys", async () => {
    await render();
    await pickButton("main", "GJ_playBtn_001.png");
    await openTab("symbol");
    const undo = button("Undo");
    const redo = button("Redo");
    expect(undo.disabled).toBe(true);

    await click(button("Symbol: Reset", setting("symbol.ref")));
    expect(provenance("symbol.ref")).toBe("inherit");
    expect(undo.disabled).toBe(false);

    await click(undo);
    expect(provenance("symbol.ref")).toBe("set");
    expect(redo.disabled).toBe(false);
    await click(redo);
    expect(provenance("symbol.ref")).toBe("inherit");

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true }));
    });
    expect(provenance("symbol.ref")).toBe("set");
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "z", ctrlKey: true, shiftKey: true, bubbles: true }));
    });
    expect(provenance("symbol.ref")).toBe("inherit");
  });
});

describe("Menu Maker: several buttons that differ", () => {
  const PLAY = "GJ_playBtn_001.png";
  const CREATOR = "GJ_creatorBtn_001.png";

  it("says mixed in a select, and sets the option that is chosen for all of them", async () => {
    await render();
    await pickButton("main", PLAY);
    await choose("mode", "Template only");
    await projectSent();
    await click(tile(CREATOR), { ctrlKey: true });
    await until("the two together", () => provenance("mode") === "mixed");
    expect(selectLabel("mode")).toBe("Mixed");
    await click(one(".tm-app-select-trigger", setting("mode")));
    // "Mixed" says how it is. It cannot be chosen.
    expect(selectOptions().filter((option) => option.disabled).map(text)).toEqual(["Mixed"]);
    await click(one(".tm-app-select-trigger", setting("mode")));

    await choose("mode", "Template with a symbol or text");
    expect(selectLabel("mode")).toBe("Template with a symbol or text");
    await click(one(".tm-app-select-trigger", setting("mode")));
    expect(selectOptions().map(text)).not.toContain("Mixed");
    const sent = await projectSent();
    expect([sent.buttons[PLAY]?.mode, sent.buttons[CREATOR]?.mode]).toEqual(["compose", "compose"]);
  });

  it("is mixed per direction of an offset, and keeps the other direction of each button", async () => {
    await render();
    const typeInto = async (label: string, value: number): Promise<void> => {
      await type(numberIn(partSlider("symbol.offset", label)), String(value));
      await projectSent();
    };
    await pickButton("main", PLAY);
    await openTab("symbol");
    await typeInto("Horizontal", 10);
    await typeInto("Vertical", 20);
    await click(tile(CREATOR));
    await openTab("symbol");
    await typeInto("Horizontal", 10);
    await typeInto("Vertical", -5);

    await click(tile(PLAY), { ctrlKey: true });
    await until("the two together", () => provenance("symbol.offset") === "mixed");
    // Sideways they agree: that value is shown. Only the other one is mixed.
    expect(numberIn(partSlider("symbol.offset", "Horizontal")).value).toBe("10");
    expectMixedSlider(partSlider("symbol.offset", "Vertical"));

    await typeInto("Horizontal", 30);
    const sent = (await projectSent()).buttons;
    expect(sent[PLAY]?.symbol?.offset).toEqual([0.3, 0.2]);
    expect(sent[CREATOR]?.symbol?.offset).toEqual([0.3, -0.05]);
    // The whole change is one step back.
    await click(button("Undo"));
    const undone = (await projectSent()).buttons;
    expect(undone[PLAY]?.symbol?.offset).toEqual([0.1, 0.2]);
    expect(undone[CREATOR]?.symbol?.offset).toEqual([0.1, -0.05]);
  });

  it("is mixed per part of an outline, and keeps the other parts of each button", async () => {
    await render();
    await pickButton("main", PLAY);
    await openTab("label");
    await type(numberIn(partSlider("label.stroke", "Width")), "25");
    await projectSent();
    await click(tile(CREATOR), { ctrlKey: true });
    await until("the two together", () => provenance("label.stroke") === "mixed");
    expectMixedSlider(partSlider("label.stroke", "Width"));
    // Both outlines have the menu's color.
    expect(swatchHex("label.stroke")).toBe("#06344C");

    await pickColor("label.stroke", "#ff0000");
    const sent = (await projectSent()).buttons;
    expect(sent[PLAY]?.label?.stroke).toEqual({ color: "#ff0000", width: 0.25 });
    expect(sent[CREATOR]?.label?.stroke).toEqual({ color: "#ff0000", width: 0.09 });
    expect(swatchHex("label.stroke")).toBe("#FF0000");
    expectMixedSlider(partSlider("label.stroke", "Width"));
  });

  it("shows a checkbox that is neither on nor off, and ticks it for all of them", async () => {
    await render();
    await pickButton("main", PLAY);
    await openTab("label");
    const italic = (): HTMLInputElement => one<HTMLInputElement>('input[type="checkbox"]', setting("label.italic"));
    await click(italic());
    await projectSent();
    await click(tile(CREATOR), { ctrlKey: true });
    await until("the two together", () => provenance("label.italic") === "mixed");
    expect(italic().indeterminate).toBe(true);

    await click(italic());
    expect(italic().indeterminate).toBe(false);
    expect(italic().checked).toBe(true);
    const sent = (await projectSent()).buttons;
    expect([sent[PLAY]?.label?.italic, sent[CREATOR]?.label?.italic]).toEqual([true, true]);
  });

  it("does not say mixed beside a value all of them have, wherever each gets it", async () => {
    await render();
    await pickButton("main", PLAY);
    await openTab("symbol");
    // What the menu gives the other button already.
    await pickColor("tint", "#ffffff");
    await projectSent();
    await click(tile(CREATOR), { ctrlKey: true });
    await projectSent();
    expect(swatchHex("tint")).toBe("#FFFFFF");
    expect(text(setting("tint"))).not.toContain("Mixed");
  });
});

// ---- Colors --------------------------------------------------------------------------------------

const TEMPLATE_COLORS = ["template.tint", "template.hue", "template.saturation", "template.brightness"] as const;

describe("Menu Maker: colors", () => {
  it("tints the template by a hex and changes its hue, saturation and brightness, each a setting", async () => {
    await render();
    // All Buttons, on the Template tab. Nothing is said about the template's colors yet.
    expect(text(one('[data-colors="template"] h4'))).toBe("Template colors");
    for (const path of TEMPLATE_COLORS) {
      expect(provenance(path)).toBe("inherit");
      expect(text(setting(path))).toContain("From Default");
    }
    expect(swatchHex("template.tint")).toBe("#FFFFFF");
    expect(sliderField("template.hue").value).toBe("0°");

    await pickColor("template.tint", "#3a7bff");
    expect(provenance("template.tint")).toBe("set");
    expect(swatchHex("template.tint")).toBe("#3A7BFF");
    // The other three are still not said.
    expect(provenance("template.hue")).toBe("inherit");

    await slide("template.hue", -40);
    await slide("template.saturation", 25);
    await slide("template.brightness", -10);
    for (const path of TEMPLATE_COLORS) {
      expect(provenance(path)).toBe("set");
      expect(text(setting(path))).toContain("Set here");
    }
    const sent = await projectSent();
    expect(sent.global.template).toMatchObject({ tint: "#3a7bff", hue: -40, saturation: 0.25, brightness: -0.1 });
    // The templates themselves are the ones the project had.
    expect(sent.global.template?.shapes?.circle).toBe("tpl-aqua-circle");

    // The pictures in the grid are asked for with the new colors.
    await until("the previews", () => {
      const asked = lastCall("menu_maker_preview").args?.project as MenuMakerProject;
      return asked.global.template?.brightness === -0.1;
    });

    // One of them goes back to what weaker scopes give: nothing.
    await click(button("Hue: Reset", setting("template.hue")));
    expect(provenance("template.hue")).toBe("inherit");
    const after = await projectSent();
    await until("no hue", () => sliderField("template.hue").value === "0°");
    expect(text(setting("template.hue"))).toContain("From Default");
    expect(after.global.template?.hue).toBeUndefined();
    expect(after.global.template).toMatchObject({ tint: "#3a7bff", saturation: 0.25, brightness: -0.1 });
  });

  describe("hue, saturation and brightness, on the colored slider of the other tools", () => {
    /** Each with its range, its word, and the step of an arrow key as the field shows it. */
    const SLIDERS = [
      { path: "template.hue", key: "hue", label: "Hue", limit: "180", step: "1", perUnit: 1, end: "-180°", typed: "-45°" },
      { path: "template.saturation", key: "saturation", label: "Saturation", limit: "1", step: "0.01", perUnit: 100, end: "-100%", typed: "-45%" },
      { path: "template.brightness", key: "brightness", label: "Brightness", limit: "1", step: "0.01", perUnit: 100, end: "-100%", typed: "-45%" },
    ] as const;

    it("goes around the whole color wheel, and shows the color the other changes leave", async () => {
      await render();
      const wheel = hsvTrack("template.hue");
      expect(wheel).toHaveLength(13);
      // Half a turn either way is the same color; between the two no color comes twice.
      expect(wheel[0]).toBe(wheel[12]);
      expect(new Set(wheel).size).toBe(12);
      expect(hsvThumb("template.hue")).toBe(wheel[6]);

      await slide("template.hue", 30);
      expect(hsvThumb("template.hue")).toBe(wheel[7]);
      // The other two start from the turned color.
      expect(hsvTrack("template.saturation")[6]).toBe(wheel[7]);
      expect(hsvTrack("template.brightness")[6]).toBe(wheel[7]);
      // Without saturation every turn gives the same gray.
      await slide("template.saturation", -100);
      expect(new Set(hsvTrack("template.hue")).size).toBe(1);
      expect(hsvThumb("template.saturation")).toBe(hsvTrack("template.saturation")[0]);
    });

    it("paints brightness from black to white, and saturation from gray to vivid", async () => {
      await render();
      const brightness = hsvTrack("template.brightness");
      expect(brightness).toHaveLength(13);
      expect([brightness[0], brightness[12]]).toEqual(["rgb(0 0 0)", "rgb(255 255 255)"]);
      expect(hsvThumb("template.brightness")).toBe(brightness[6]);
      const saturation = hsvTrack("template.saturation");
      expect(saturation[0]).toMatch(/^rgb\((\d+) \1 \1\)$/);
      expect(saturation[12]).toMatch(/^rgb\(0 /);
      expect(hsvThumb("template.saturation")).toBe(saturation[6]);

      await slide("template.brightness", 100);
      expect(new Set(hsvTrack("template.saturation"))).toEqual(new Set(["rgb(255 255 255)"]));
    });

    for (const { path, key, label, limit, step, perUnit, end, typed } of SLIDERS) {
      it(`${key}: says its value to a screen reader, and keeps to its range`, async () => {
        await render();
        const range = hsvRange(path);
        expect([range.min, range.max, range.step, range.value]).toEqual([`-${limit}`, limit, step, "0"]);
        expect(text(document.getElementById(range.getAttribute("aria-labelledby") ?? ""))).toBe(label);
        expect(range.title).toBe("Double-click to reset");
        await slide(path, -400);
        expect(range.getAttribute("aria-valuetext")).toBe(end);
        expect((await projectSent()).global.template?.[key]).toBe(-Number(limit));

        // The arrow keys of the field go by its smallest step.
        await act(async () => {
          sliderField(path).dispatchEvent(
            new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true, cancelable: true }),
          );
        });
        expect((await projectSent()).global.template?.[key]).toBe((-Number(limit) * perUnit + 1) / perUnit);

        await act(async () => {
          range.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true }));
        });
        expect((await projectSent()).global.template?.[key]).toBe(0);
      });

      it(`${key}: shows no value for buttons that differ, and gives all of them the one typed`, async () => {
        await render();
        const names = ["GJ_playBtn_001.png", "GJ_garageBtn_001.png"];
        await pickButton("main", names[0]);
        await slide(path, 90);
        await projectSent();
        await click(tile(names[1]), { ctrlKey: true });
        await until("the two together", () => provenance(path) === "mixed");
        expectMixedHsv(path);

        // Looking into the field and leaving it changes nothing.
        await act(async () => {
          sliderField(path).focus();
          sliderField(path).blur();
        });
        expectMixedHsv(path);

        await slide(path, -45);
        expect(hsvSlider(path).classList).not.toContain("is-mixed");
        expect(sliderField(path).value).toBe(typed);
        const sent = await projectSent();
        expect(names.map((name) => sent.buttons[name]?.template?.[key])).toEqual([-45 / perUnit, -45 / perUnit]);

        await click(button(`${label}: Reset`, setting(path)));
        const reset = await projectSent();
        expect(names.map((name) => reset.buttons[name]?.template)).toEqual([undefined, undefined]);
      });

      it(`${key}: comes from a weaker scope until it is set here, and can be undone`, async () => {
        await render();
        await slide(path, 30);
        await projectSent();
        await pickButton("main", "GJ_playBtn_001.png");
        const inherited = sliderField(path).value;
        expect(inherited).toMatch(/^\+30/);
        expect(provenance(path)).toBe("inherit");
        expect(text(setting(path))).toContain("From All Buttons");

        await slide(path, -45);
        expect(provenance(path)).toBe("set");
        await click(button("Undo"));
        expect(provenance(path)).toBe("inherit");
        await until("the menu's value", () => sliderField(path).value === inherited);
        expect((await projectSent()).buttons["GJ_playBtn_001.png"]?.template).toBeUndefined();
        await click(button("Redo"));
        expect(provenance(path)).toBe("set");
        expect(sliderField(path).value).toBe(typed);
      });
    }

    it("saves the number that is being typed when Ctrl+S is pressed", async () => {
      await render();
      const field = sliderField("template.saturation");
      await act(async () => {
        field.focus();
      });
      await type(field, "25");
      await act(async () => {
        field.dispatchEvent(new KeyboardEvent("keydown", { key: "s", ctrlKey: true, bubbles: true, cancelable: true }));
      });
      await until("the saved menu", () => callsOf("menu_maker_save_project").length > 0);
      const saved = lastCall("menu_maker_save_project").args?.project as MenuMakerProject;
      expect(saved.global.template?.saturation).toBe(0.25);
      // The cursor is still where it was.
      expect(document.activeElement).toBe(field);
    });
  });

  it("offers No Tint only where there is a tint to take away", async () => {
    await render();
    const noTint = (): HTMLElement | undefined =>
      all("button", setting("template.tint")).find((node) => text(node) === "No Tint");
    expect(text(setting("template.tint"))).toContain("From Default");
    expect(noTint()).toBeUndefined();

    await pickColor("template.tint", "#ff8000");
    await projectSent();
    await click(noTint() as HTMLElement);
    expect(provenance("template.tint")).toBe("none");
    expect((await projectSent()).global.template?.tint).toEqual({ none: true });
  });

  it("has no template colors where only the symbol is drawn", async () => {
    await render();
    const colors = (): Element | null => document.querySelector('[data-colors="template"]');
    const setMode = async (label: string): Promise<void> => {
      await choose("mode", label);
      await projectSent();
    };
    await pickButton("main", "GJ_creatorBtn_001.png");
    expect(colors()).not.toBeNull();
    await setMode("Symbol or text only");
    expect(colors()).toBeNull();
    await setMode("Template only");
    expect(colors()).not.toBeNull();

    // All Buttons draws symbols alone, but one button still has a template to color.
    await click(scopeRow("global"));
    await until("every button", () => scopeTitle() === "All Buttons");
    await setMode("Symbol or text only");
    await until("the stronger scopes", () => /stronger scope/.test(text(setting("mode"))));
    expect(colors()).not.toBeNull();
  });

  it("inherits a template color from a weaker scope, overrides it at a button and resets it", async () => {
    await render();
    await pickColor("template.tint", "#ff8000");
    await slide("template.hue", 30);
    await projectSent();

    await pickButton("main", "GJ_playBtn_001.png");
    // The button takes both from the whole menu, and says so.
    await until("the menu's hue", () => sliderField("template.hue").value === "+30°");
    expect(provenance("template.hue")).toBe("inherit");
    expect(text(setting("template.hue"))).toContain("From All Buttons");
    expect(provenance("template.tint")).toBe("inherit");
    expect(swatchHex("template.tint")).toBe("#FF8000");
    expect(text(setting("template.tint"))).toContain("From All Buttons");

    // Its own hue, and no tint at all.
    await slide("template.hue", -90);
    expect(provenance("template.hue")).toBe("set");
    await click(button("Tint: No Tint", setting("template.tint")));
    expect(provenance("template.tint")).toBe("none");
    expect(text(setting("template.tint"))).toContain("None, set here");
    let sent = await projectSent();
    expect(sent.buttons["GJ_playBtn_001.png"]?.template).toEqual({ hue: -90, tint: { none: true } });
    expect(sent.global.template).toMatchObject({ tint: "#ff8000", hue: 30 });

    // The whole menu now says how many buttons decide for themselves.
    await click(button("Back to Main Menu"));
    await click(scopeRow("global"));
    await until("every button", () => scopeTitle() === "All Buttons");
    await until("the stronger scope", () => /1 button gets this from a stronger scope/.test(text(setting("template.hue"))));

    // Reset at the button: the menu's values are back.
    await pickButton("main", "GJ_playBtn_001.png");
    await click(button("Hue: Reset", setting("template.hue")));
    await click(button("Tint: Reset", setting("template.tint")));
    expect(provenance("template.hue")).toBe("inherit");
    expect(provenance("template.tint")).toBe("inherit");
    sent = await projectSent();
    expect(sent.buttons["GJ_playBtn_001.png"]?.template).toBeUndefined();
    await until("the menu's hue again", () => sliderField("template.hue").value === "+30°");
    expect(swatchHex("template.tint")).toBe("#FF8000");
  });

  it("says mixed for several buttons with different template colors, and one change reaches them all", async () => {
    await render();
    await pickButton("main", "GJ_playBtn_001.png");
    await slide("template.brightness", 20);
    await projectSent();

    await click(tile("GJ_garageBtn_001.png"), { ctrlKey: true });
    expect(scopeTitle()).toBe("2 buttons");
    await until("the two answers", () => provenance("template.brightness") === "mixed");
    expect(text(setting("template.brightness"))).toContain("Set here for some buttons");
    // No value is shown as if it were the one of both.
    expectMixedHsv("template.brightness");
    // Neither says anything about the saturation: that is not mixed.
    expect(provenance("template.saturation")).toBe("inherit");

    await slide("template.brightness", -35);
    expect(provenance("template.brightness")).toBe("set");
    expect(hsvSlider("template.brightness").classList).not.toContain("is-mixed");
    expect(sliderField("template.brightness").value).toBe("-35%");
    const sent = await projectSent();
    expect(sent.buttons["GJ_playBtn_001.png"]?.template?.brightness).toBe(-0.35);
    expect(sent.buttons["GJ_garageBtn_001.png"]?.template?.brightness).toBe(-0.35);

    await click(button("Brightness: Reset", setting("template.brightness")));
    const reset = await projectSent();
    expect(reset.buttons["GJ_playBtn_001.png"]?.template).toBeUndefined();
    expect(reset.buttons["GJ_garageBtn_001.png"]?.template).toBeUndefined();
  });

  it("shows no color for buttons of different colors, and starts the picker from the first one", async () => {
    await render();
    // One leaves the symbol its own colors, the other has a yellow symbol.
    const names = ["GJ_garageBtn_001.png", "GJ_playBtn_001.png"];
    await pickButtons("main", names);
    await openTab("symbol");
    expect(provenance("tint")).toBe("mixed");
    const trigger = one(".tm-cp-trigger", setting("tint"));
    expect(text(one(".tm-cp-trigger-hex", trigger))).toBe("Mixed");
    expect(trigger.getAttribute("aria-label")).toContain("Mixed");
    expect(one(".tm-cp-trigger-swatch i", trigger).getAttribute("style")).toBeNull();

    await click(trigger);
    await until("the color picker", () => document.querySelector(".tm-cp-hex-input"));
    expect(one<HTMLInputElement>(".tm-cp-hex-input").value).toBe("#FFE066");
    expect(text(setting("tint"))).toContain("The picker starts from the color of GJ_playBtn_001.");
    await click(trigger);

    // The color the picker starts from can be chosen for all of them, too.
    await pickColor("tint", "#ffe066");
    expect(provenance("tint")).toBe("set");
    expect(swatchHex("tint")).toBe("#FFE066");
    const sent = await projectSent();
    expect(names.map((name) => sent.buttons[name]?.tint)).toEqual(["#ffe066", "#ffe066"]);
  });

  it("changes the colors of the buttons in one state only, on request", async () => {
    await render();
    const states = all<HTMLElement>('.tm-mm-inspector-head [role="radio"]');
    await click(states[4]);
    await slide("template.saturation", -100);
    expect(provenance("template.saturation")).toBe("set");
    const sent = await projectSent();
    expect(sent.global.states?.disabled?.template).toEqual({ saturation: -1 });
    expect(sent.global.template?.saturation).toBeUndefined();

    // For every state nothing is set here, and the buttons no longer all get the same.
    await click(all<HTMLElement>('.tm-mm-inspector-head [role="radio"]')[0]);
    expect(provenance("template.saturation")).toBe("mixed");
    expect(text(setting("template.saturation"))).toContain("Mixed");
    // Back in the state that has it, it can be reset.
    await click(all<HTMLElement>('.tm-mm-inspector-head [role="radio"]')[4]);
    await click(button("Saturation: Reset", setting("template.saturation")));
    // What the project already said for that state is all that is left of it.
    expect((await projectSent()).global.states?.disabled).toEqual({ tint: "#7d8797" });
  });

  it("colors the symbol by a hex at the scope on screen, or leaves it its own colors", async () => {
    await render();
    await click(button("Show the kinds of Round"));
    await click(scopeRow("kind:round.symbol"));
    await until("the circles", () => scopeTitle() === "Circle with a symbol");
    await openTab("symbol");
    // The whole menu gives white.
    expect(provenance("tint")).toBe("inherit");
    expect(swatchHex("tint")).toBe("#FFFFFF");
    expect(text(setting("tint"))).toContain("From All Buttons");

    await pickColor("tint", "#00e5ff");
    expect(provenance("tint")).toBe("set");
    expect(swatchHex("tint")).toBe("#00E5FF");
    expect((await projectSent()).kinds["round.symbol"]?.tint).toBe("#00e5ff");

    await click(button("Symbol color: Own Colors", setting("tint")));
    expect(provenance("tint")).toBe("none");
    expect((await projectSent()).kinds["round.symbol"]?.tint).toEqual({ none: true });

    await click(button("Symbol color: Reset", setting("tint")));
    expect(provenance("tint")).toBe("inherit");
    expect((await projectSent()).kinds["round.symbol"]).toBeUndefined();
  });

  it("undoes and redoes a color, a whole drag of the picker as one step", async () => {
    await render();
    const undo = button("Undo");
    const redo = button("Redo");
    await slide("template.hue", 60);
    await pickColor("template.tint", "#ff0066");
    expect(provenance("template.tint")).toBe("set");

    await click(undo);
    expect(provenance("template.tint")).toBe("inherit");
    expect(provenance("template.hue")).toBe("set");
    await click(undo);
    expect(provenance("template.hue")).toBe("inherit");
    expect(undo.disabled).toBe(true);
    expect((await projectSent()).global.template?.hue).toBeUndefined();

    await click(redo);
    await click(redo);
    expect(redo.disabled).toBe(true);
    expect(swatchHex("template.tint")).toBe("#FF0066");
    expect((await projectSent()).global.template).toMatchObject({ hue: 60, tint: "#ff0066" });
  });
});

// ---- Menu FX -------------------------------------------------------------------------------------

describe("Menu Maker: Menu FX", () => {
  it("keeps one stack for the template and one for the symbol", async () => {
    await render();
    await openTab("menuFx");
    expect(one(".tm-mm-fx").getAttribute("data-fx-target")).toBe("template");
    expect(fxRow("dropShadow").getAttribute("data-provenance")).toBe("set");
    expect(fxBox("dropShadow").checked).toBe(true);
    expect(fxBox("stroke").checked).toBe(false);

    await fxTarget("symbol");
    expect(fxRow("stroke").getAttribute("data-provenance")).toBe("set");
    expect(fxBox("stroke").checked).toBe(true);
    expect(fxBox("dropShadow").checked).toBe(false);
    // The settings made at this scope are counted per part and on the tab.
    expect(all('.tm-mm-fx-top [role="radio"]').map(text)).toEqual(["Template (1)", "Symbol (1)"]);
    expect(text(one("#tm-mm-inspector-tab-menuFx"))).toBe("Menu FX (2)");
  });

  it("inherits, overrides and resets each effect on its own", async () => {
    await render();
    await pickButton("main", "GJ_creatorBtn_001.png");
    await openTab("menuFx");
    await fxTarget("symbol");

    // Inherited from the global scope, and said so.
    expect(fxRow("stroke").getAttribute("data-provenance")).toBe("inherit");
    expect(text(fxRow("stroke"))).toContain("All Buttons");
    expect(fxBox("stroke").checked).toBe(true);

    // Switched off here: this button has none, whatever the weaker scopes say.
    await click(fxBox("stroke"));
    expect(fxRow("stroke").getAttribute("data-provenance")).toBe("none");
    expect(fxBox("stroke").checked).toBe(false);
    const own = async (): Promise<MenuMakerProject["buttons"][string] | undefined> =>
      (await projectSent()).buttons["GJ_creatorBtn_001.png"];
    expect((await own())?.menuFx?.symbol?.effects?.stroke).toEqual({ none: true });

    // Another effect set here only; the stroke stays as it was left.
    await click(fxBox("outerGlow"));
    expect(fxRow("outerGlow").getAttribute("data-provenance")).toBe("set");
    expect((await own())?.menuFx?.symbol?.effects?.outerGlow).toMatchObject({ type: "outerGlow", enabled: true });
    expect((await own())?.menuFx?.symbol?.effects?.stroke).toEqual({ none: true });
    // Its settings open under its row.
    expect(one(".tm-mm-fx-open").previousElementSibling).toBe(fxRow("outerGlow"));

    // Reset gives the stroke back to the weaker scope, and leaves the glow alone.
    await click(button("Stroke: Reset", fxRow("stroke")));
    expect(fxRow("stroke").getAttribute("data-provenance")).toBe("inherit");
    // What it inherits is the engine's to say, and the row waits for it.
    expect(text(fxRow("stroke"))).toContain("updating");
    await until("the inherited stroke", () => fxBox("stroke").checked);
    expect(text(fxRow("stroke"))).toContain("All Buttons");
    expect((await own())?.menuFx?.symbol?.effects).toEqual({
      outerGlow: expect.objectContaining({ type: "outerGlow", enabled: true }),
    });

    // The template's stack was never touched.
    expect((await own())?.menuFx?.template).toBeUndefined();
    await fxTarget("template");
    expect(fxRow("dropShadow").getAttribute("data-provenance")).toBe("inherit");
    expect(fxRow("outerGlow").getAttribute("data-provenance")).toBeNull();
  });

  it("copies an inherited effect to the scope when it is changed there", async () => {
    await render();
    await pickButton("main", "GJ_creatorBtn_001.png");
    await openTab("menuFx");
    await fxTarget("symbol");
    await click(one(".tm-fx-row-name", fxRow("stroke")));

    const open = one(".tm-mm-fx-open");
    const caption = all<HTMLLabelElement>("label.tm-sld-lab", open).find((node) => text(node) === "Size");
    const size = caption ? document.getElementById(caption.htmlFor) : null;
    expect(size).toBeInstanceOf(HTMLInputElement);
    const before = Number((size as HTMLInputElement).value);
    await type(size as HTMLInputElement, String(before + 3));
    await act(async () => {
      (size as HTMLInputElement).blur();
    });

    expect(fxRow("stroke").getAttribute("data-provenance")).toBe("set");
    const stroke = (await projectSent()).buttons["GJ_creatorBtn_001.png"]?.menuFx?.symbol?.effects?.stroke;
    expect(stroke).toMatchObject({ type: "stroke", enabled: true, size: before + 3 });
    // The global scope keeps its own.
    expect((await projectSent()).global.menuFx?.symbol?.effects?.stroke).toMatchObject({ size: before });
  });

  it("shows no settings of an effect that differs between buttons, and gives all of them the first one's", async () => {
    await render();
    const names = ["GJ_playBtn_001.png", "GJ_creatorBtn_001.png"];
    await pickButtons("main", names);
    await openTab("menuFx");
    // Only the play button has a stroke around its template.
    await until("the two stacks", () => fxRow("stroke").getAttribute("data-provenance") === "mixed");
    expect(fxBox("stroke").indeterminate).toBe(true);
    await click(one(".tm-fx-row-name", fxRow("stroke")));
    const page = one(".tm-mm-fx-open");
    expect(text(page)).toContain("These buttons have different settings here.");
    expect(page.querySelector(".tm-fx-sld")).toBeNull();

    await click(button("Use Those of GJ_playBtn_001 for All", page));
    expect(fxRow("stroke").getAttribute("data-provenance")).toBe("set");
    expect(fxBox("stroke").indeterminate).toBe(false);
    expect(fxBox("stroke").checked).toBe(true);
    expect(one(".tm-mm-fx-open").querySelector(".tm-fx-sld")).not.toBeNull();
    const sent = (await projectSent()).buttons;
    const strokes = names.map((name) => sent[name]?.menuFx?.template?.effects?.stroke);
    expect(strokes[0]).toMatchObject({ type: "stroke", size: 8, color: [255, 209, 102] });
    expect(strokes[1]).toEqual(strokes[0]);
  });

  it("is mixed per part of the global light, and keeps the other part of each button", async () => {
    await render();
    const light = (label: string): HTMLElement => {
      const found = all(".tm-mm-fx-open .tm-fx-sld").find((node) => text(one(".tm-sld-lab", node)) === label);
      if (!found) {
        throw new Error(`no slider ${label}`);
      }
      return found;
    };
    const names = ["GJ_playBtn_001.png", "GJ_creatorBtn_001.png"];
    await pickButton("main", names[0]);
    await openTab("menuFx");
    await click(button("Blending Options"));
    await type(numberIn(light("Angle")), "45");
    await projectSent();
    await click(tile(names[1]), { ctrlKey: true });
    await until("the two lights", () => light("Angle").classList.contains("is-mixed"));
    expectMixedSlider(light("Angle"));
    expect(numberIn(light("Altitude")).value).toBe(String(MASS_FX_STYLE_DEFAULTS.globalLight.altitude));

    await type(numberIn(light("Altitude")), "60");
    const sent = (await projectSent()).buttons;
    expect(names.map((name) => sent[name]?.menuFx?.template?.globalLight)).toEqual([
      { angle: 45, altitude: 60 },
      { ...MASS_FX_STYLE_DEFAULTS.globalLight, altitude: 60 },
    ]);
  });

  it("applies a saved style to the stack on screen, and saves the stack as a style", async () => {
    await render();
    await pickButton("main", "GJ_creatorBtn_001.png");
    await openTab("menuFx");
    await click(button("Saved Styles…"));
    const styles = dialog("styles");
    await until("the saved styles", () => styles.querySelector('[data-style="style-neon"]'));
    expect(all("[data-style]", styles)).toHaveLength(3);

    await click(button("Apply to Template", one('[data-style="style-neon"]', styles)));
    await until("the style on the button", () => !hasDialog("styles"));
    const stack = (await projectSent()).buttons["GJ_creatorBtn_001.png"]?.menuFx?.template;
    expect(stack?.effects?.stroke).toMatchObject({ type: "stroke", enabled: true });
    expect(stack?.effects?.outerGlow).toMatchObject({ type: "outerGlow", enabled: true });
    // What the button inherited and the style does not have is switched off here.
    expect(stack?.effects?.dropShadow).toEqual({ none: true });
    expect(fxRow("outerGlow").getAttribute("data-provenance")).toBe("set");
    expect(fxRow("dropShadow").getAttribute("data-provenance")).toBe("none");

    await click(button("Saved Styles…"));
    const again = dialog("styles");
    await until("the saved styles", () => again.querySelector("[data-style]"));
    await type(one<HTMLInputElement>('input[placeholder="Style name"]', again), "Neon button");
    await click(button("Save Style", again));
    await until("the new style", () => all("[data-style]", again).length === 4);
    const saved = lastCall("menu_maker_style_save").args as { name: string };
    expect(saved.name).toBe("Neon button");
  });

  it("asks before it saves a second style of one name, and can replace the first", async () => {
    await render();
    await openTab("menuFx");
    await click(button("Saved Styles…"));
    const styles = dialog("styles");
    await until("the saved styles", () => styles.querySelector('[data-style="style-neon"]'));
    const name = (): HTMLInputElement => one<HTMLInputElement>('input[placeholder="Style name"]', styles);
    await type(name(), "neon glow");
    await click(button("Save Style", styles));
    expect(callsOf("menu_maker_style_save")).toHaveLength(0);
    await click(button("Keep Both", styles));
    await until("the second style", () => all("[data-style]", styles).length === 4);

    await type(name(), "Gold bevel");
    await click(button("Save Style", styles));
    await click(button("Replace", styles));
    await until("the save", () => callsOf("menu_maker_style_save").length === 2);
    expect(lastCall("menu_maker_style_save").args).toMatchObject({ id: "style-gold", name: "Gold bevel" });
    await until("the list again", () => name().value === "");
    expect(all("[data-style]", styles)).toHaveLength(4);
  });

  it("exports a saved style to a file, and deletes one after asking", async () => {
    await render();
    await openTab("menuFx");
    await click(button("Saved Styles…"));
    const styles = dialog("styles");
    await until("the saved styles", () => styles.querySelector('[data-style="style-neon"]'));
    const row = (): HTMLElement => one('[data-style="style-neon"]', styles);

    await click(button("Export “Neon glow”", row()));
    await until("the export", () => callsOf("menu_maker_style_export").length === 1);
    expect(lastCall("menu_maker_style_export").args).toEqual({
      id: "style-neon",
      path: "/home/you/Documents/neon-glow.json",
    });
    // The screen says it went through.
    await until("the word about it", () => /Style “Neon glow” was exported\./.test(text(one(".tm-mm-banner"))));

    await click(button("Delete “Neon glow”", row()));
    expect(callsOf("menu_maker_style_delete")).toHaveLength(0);
    await click(button("Delete", row()));
    await until("the list without it", () => styles.querySelector('[data-style="style-neon"]') === null);
    expect(lastCall("menu_maker_style_delete").args).toEqual({ id: "style-neon" });
    expect(all("[data-style]", styles)).toHaveLength(2);
  });
});

// ---- Symbols ---------------------------------------------------------------------------------------

describe("Menu Maker: the symbol picker", () => {
  const openPicker = async (): Promise<HTMLElement> => {
    await openTab("symbol");
    await click(button("Choose…", setting("symbol.ref")));
    const picker = dialog("symbols");
    await until("the symbols", () => picker.querySelector("[data-symbol]"));
    return picker;
  };

  it("lists the five bundled sets and the user's symbols, with the button's preset", async () => {
    await render();
    await pickButton("main", "GJ_creatorBtn_001.png");
    const picker = await openPicker();

    const sets = all("[data-set]", picker).map((node) => [node.getAttribute("data-set"), text(node)]);
    expect(sets).toEqual([
      ["all", "All Sets1485"],
      ["phosphor", "Phosphor325"],
      ["lucide", "Lucide300"],
      ["tabler", "Tabler326"],
      ["fontawesome", "Font Awesome Free300"],
      ["game-icons", "game-icons.net234"],
      ["mine", "My Symbols2"],
    ]);
    expect(text(one(".tm-mm-preset", picker))).toMatch(/Preset for this button/i);
    expect(text(one(".tm-mm-preset", picker))).toContain("Create");
  });

  it("filters by set and by word, and gives the chosen symbol to the scope", async () => {
    await render();
    await pickButton("main", "GJ_creatorBtn_001.png");
    const picker = await openPicker();

    await click(one('[data-set="lucide"]', picker));
    await until("lucide only", () =>
      all("[data-symbol]", picker).every((node) => node.getAttribute("data-symbol")?.startsWith("lucide:")),
    );
    await type(one<HTMLInputElement>('input[placeholder="Search symbols"]', picker), "rocket");
    await until("the match", () => all("[data-symbol]", picker).length === 1);
    expect(all("[data-symbol]", picker)[0].getAttribute("data-symbol")).toBe("lucide:rocket");

    const use = button("Use Symbol", picker);
    expect(use.disabled).toBe(true);
    await click(one('[data-symbol="lucide:rocket"]', picker));
    expect(use.disabled).toBe(false);
    // Who made it is shown before it is used.
    expect(text(one(".tm-mm-symbol-facts", picker))).toMatch(/Lucide.*ISC/);
    await click(use);

    expect(hasDialog("symbols")).toBe(false);
    expect(provenance("symbol.ref")).toBe("set");
    expect((await projectSent()).buttons["GJ_creatorBtn_001.png"]?.symbol?.ref).toBe("lucide:rocket");
    await until("the symbol's name", () => /rocket/.test(text(setting("symbol.ref"))));
  });

  it("goes back to the preset symbol, or to no symbol, from the picker", async () => {
    await render();
    await pickButton("main", "GJ_playBtn_001.png");
    let picker = await openPicker();
    await click(button("Use Preset", picker));
    expect(hasDialog("symbols")).toBe(false);
    expect((await projectSent()).buttons["GJ_playBtn_001.png"]?.symbol?.ref).toBe("preset");

    picker = await openPicker();
    await click(button("No Symbol", picker));
    expect((await projectSent()).buttons["GJ_playBtn_001.png"]?.symbol?.ref).toEqual({ none: true });
    expect(provenance("symbol.ref")).toBe("none");
  });

  it("uses one of the user's own symbols", async () => {
    await render();
    await pickButton("main", "GJ_creatorBtn_001.png");
    const picker = await openPicker();
    await click(one('[data-set="mine"]', picker));
    await until("the user's symbols", () => picker.querySelector('[data-asset="sym-heart"]'));
    // One click: a picture of the user's has nothing more to say about itself.
    await click(one('[data-asset="sym-heart"]', picker));
    expect(hasDialog("symbols")).toBe(false);
    expect((await projectSent()).buttons["GJ_creatorBtn_001.png"]?.symbol?.ref).toBe("user:sym-heart");
    await until("its name", () => /Pixel heart/.test(text(setting("symbol.ref"))));
  });
});

// ---- Templates ---------------------------------------------------------------------------------------

describe("Menu Maker: the library", () => {
  it("chooses a template for a shape at the scope on screen", async () => {
    await render();
    await click(scopeRow("family:garage"));
    await until("the garage", () => scopeTitle() === "Garage");
    const row = all('.tm-mm-inspector [data-setting^="template.shapes."]')[0];
    const path = row.getAttribute("data-setting") ?? "";
    const shape = path.split(".")[2];
    await click(button("Choose…", row));

    const library = dialog("library");
    await until("the templates", () => library.querySelector("[data-asset]"));
    const offered = all("[data-asset]", library);
    expect(offered.length).toBeGreaterThan(0);
    const picked = offered[0].getAttribute("data-asset") ?? "";
    await click(offered[0]);
    await click(button("Use This", library));

    expect(hasDialog("library")).toBe(false);
    expect((await projectSent()).families.garage?.template?.shapes?.[shape as "circle"]).toBe(picked);
    expect(setting(path).getAttribute("data-provenance")).toBe("set");
  });

  describe("with changes that are not saved", () => {
    /** Opens the library to choose a template for the round buttons and renames one in it. */
    const renameOne = async (): Promise<HTMLElement> => {
      await render();
      await click(scopeRow("family:round"));
      await until("the round buttons", () => scopeTitle() === "Round");
      await click(button("Choose…", setting("template.shapes.circle")));
      const library = dialog("library");
      await until("the templates", () => library.querySelector('[data-asset="tpl-ember-circle"]'));
      await click(one('[data-asset="tpl-aqua-circle"]', library));
      await type(nameOf(library), "Aqua ring");
      return library;
    };
    const nameOf = (library: HTMLElement): HTMLInputElement =>
      one<HTMLInputElement>(".tm-mm-asset-detail input", library);
    const question = (): Element | null => document.querySelector('[data-unsaved="library"]');
    const picked = async (): Promise<unknown> =>
      (await projectSent()).families.round?.template?.shapes?.circle;
    /** Two clicks, the way a browser reports them. */
    const doubleClick = async (node: HTMLElement): Promise<void> => {
      await click(node);
      await click(node);
      await act(async () => {
        node.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true }));
      });
    };

    it("does not use the changed picture on a double-click before the user says what happens to them", async () => {
      const library = await renameOne();
      await doubleClick(one('[data-asset="tpl-aqua-circle"]', library));
      expect(hasDialog("library")).toBe(true);
      expect(text(question())).toBe("“Aqua ring” has changes that are not saved.");
      expect(callsOf("menu_maker_library_update")).toHaveLength(0);

      await click(button("Save and Continue", library));
      await until("the library to close", () => !hasDialog("library"));
      expect(lastCall("menu_maker_library_update").args).toMatchObject({
        id: "tpl-aqua-circle",
        update: { name: "Aqua ring" },
      });
      expect(await picked()).toBe("tpl-aqua-circle");
    });

    it("asks before a double-click on another picture as well, and goes on without the changes", async () => {
      const library = await renameOne();
      await doubleClick(one('[data-asset="tpl-ember-circle"]', library));
      // The first of the two clicks has not dropped the changes either.
      expect(hasDialog("library")).toBe(true);
      expect(question()).not.toBeNull();
      expect(nameOf(library).value).toBe("Aqua ring");

      await click(button("Discard Changes", library));
      expect(hasDialog("library")).toBe(false);
      expect(callsOf("menu_maker_library_update")).toHaveLength(0);
      expect(await picked()).toBe("tpl-ember-circle");
    });

    it("asks before another picture is opened and before the window closes, and Cancel keeps the changes", async () => {
      const library = await renameOne();
      for (const leave of [
        () => click(one('[data-asset="tpl-ember-circle"]', library)),
        () => click(button("Close", library)),
        () => click(button("Add Pictures…", library)),
        () =>
          act(async () => {
            library.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
          }),
      ]) {
        await leave();
        expect(question()).not.toBeNull();
        await click(button("Cancel", library));
        expect(question()).toBeNull();
        expect(nameOf(library).value).toBe("Aqua ring");
      }

      await click(button("Close", library));
      await click(button("Discard Changes", library));
      expect(hasDialog("library")).toBe(false);
      expect(callsOf("menu_maker_library_update")).toHaveLength(0);
    });

    it("uses a picture on a double-click at once when nothing was changed", async () => {
      const library = await renameOne();
      await type(nameOf(library), "Aqua circle");
      await doubleClick(one('[data-asset="tpl-ember-circle"]', library));
      expect(hasDialog("library")).toBe(false);
      expect(await picked()).toBe("tpl-ember-circle");
    });
  });

  it("removes a picture from the library after asking", async () => {
    await render();
    await click(button("Library"));
    const library = dialog("library");
    await until("the templates", () => library.querySelector('[data-asset="tpl-slate-tab"]'));
    const before = all("[data-asset]", library).length;
    await click(one('[data-asset="tpl-slate-tab"]', library));

    await click(button("Remove", library));
    expect(text(library)).toContain("Buttons that use this picture will lose it.");
    expect(callsOf("menu_maker_library_remove")).toHaveLength(0);
    await click(button("Remove", library));
    await until("the library without it", () => library.querySelector('[data-asset="tpl-slate-tab"]') === null);
    expect(lastCall("menu_maker_library_remove").args).toEqual({ id: "tpl-slate-tab" });
    expect(all("[data-asset]", library)).toHaveLength(before - 1);
  });

  it("asks who made a picture before it is added, and keeps the answer", async () => {
    await render();
    await click(button("Library"));
    const library = dialog("library");
    await until("the templates", () => library.querySelector("[data-asset]"));
    const before = all("[data-asset]", library).length;

    await click(button("Add Pictures…", library));
    await until("the question", () => /Who made this\?/i.test(text(library)));
    expect(text(library)).toContain("ring.svg");
    // "I'm not sure" is allowed: it is a warning, not a stop.
    const unsure = all<HTMLInputElement>('input[name="tm-mm-credit-origin"]', library).find((node) =>
      /I'm not sure/.test(text(node.closest("label"))),
    );
    expect(unsure).toBeDefined();
    await click(unsure as HTMLInputElement);
    await click(button(/^Add 1 Picture$/, library));

    await until("the new picture", () => all("[data-asset]", library).length === before + 1);
    const sent = lastCall("menu_maker_library_import").args as {
      path: string;
      request: { kind: string; credit: { origin: string } };
    };
    expect(sent.path).toBe("/home/you/Pictures/ring.svg");
    expect(sent.request.kind).toBe("template");
    expect(sent.request.credit.origin).toBe("unknown");
  });
});

// ---- A run ----------------------------------------------------------------------------------------------

const REPORT: MenuMakerGenerateReport = {
  outputDir: "/home/you/out/aqua-menu",
  sheets: [
    { sheet: "GJ_GameSheet03", quality: "hd", generated: 163, kept: 219 },
    { sheet: "GJ_GameSheet03", quality: "uhd", generated: 163, kept: 219 },
  ],
  generated: 326,
  kept: 438,
  notes: [
    { code: "unknownSource", level: "warning", sprite: "GJ_infoBtn_001.png", message: "", subject: "tpl-found-circle" },
    { code: "trademark", level: "warning", sprite: "gj_ytIcon_001.png", message: "", subject: null },
    { code: "fontNotInstalled", level: "warning", sprite: "GJ_dailyBtn_001.png", message: "", subject: "Pusab" },
    { code: "fontNotInstalled", level: "warning", sprite: "GJ_eventBtn_001.png", message: "", subject: "Pusab" },
    { code: "symbolSetFallback", level: "info", sprite: "GJ_mapPacksBtn_001.png", message: "", subject: "phosphor:folders" },
  ],
  creditsFile: "/home/you/out/aqua-menu/CREDITS.txt",
  provenanceFile: "/home/you/out/aqua-menu/menu-maker-provenance.json",
  elapsedMs: 4200,
};

describe("Menu Maker: generating the pack", () => {
  /** A run the test finishes by hand. */
  const heldRun = () => {
    let finish: (report: MenuMakerGenerateReport) => void = () => undefined;
    let fail: (error: unknown) => void = () => undefined;
    const requests: MenuMakerGenerateRequest[] = [];
    engine.generate = (request) => {
      requests.push(request as MenuMakerGenerateRequest);
      return new Promise((resolve, reject) => {
        finish = resolve;
        fail = reject;
      });
    };
    return {
      requests,
      finish: async (report: MenuMakerGenerateReport) => act(async () => finish(report)),
      fail: async (error: unknown) => act(async () => fail(error)),
      progress: async (sheetsDone: number, sheetsTotal: number, sheet: string) =>
        act(async () => {
          engine.listeners.get("menu-maker-progress")?.({ payload: { sheetsDone, sheetsTotal, sheet } });
        }),
    };
  };

  const openRun = async (): Promise<HTMLElement> => {
    await click(button("Generate…"));
    return dialog("generate");
  };

  it("runs with the chosen qualities and folder, shows the progress, then the result and its notes", async () => {
    const run = heldRun();
    await render();
    const window_ = await openRun();
    expect(text(one(".tm-mm-stats", window_))).toMatch(/235\s*buttons to generate/);

    // Without SD, into a folder of the user's.
    const qualities = all<HTMLInputElement>('input[type="checkbox"]', window_);
    expect(qualities.map((node) => node.checked)).toEqual([true, true, true]);
    await click(qualities[0]);
    await click(all<HTMLInputElement>('input[name="tm-mm-output"]', window_)[1]);
    await until("the chosen folder", () => text(window_).includes("/home/you/Packs/Neon"));

    await click(button("Generate", window_));
    await until("the run", () => run.requests.length === 1);
    expect(run.requests[0].qualities).toEqual(["hd", "uhd"]);
    expect(run.requests[0].outputDir).toBe("/home/you/Packs/Neon");
    expect(run.requests[0].project.id).toBe("sample-aqua");

    await run.progress(1, 4, "GJ_GameSheet03-hd");
    const bar = one('[role="progressbar"]', window_);
    expect(bar.getAttribute("aria-valuenow")).toBe("1");
    expect(bar.getAttribute("aria-valuemax")).toBe("4");
    expect(text(window_)).toContain("GJ_GameSheet03-hd");
    // The window stays while the run is on.
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(hasDialog("generate")).toBe(true);

    await run.finish(REPORT);
    await until("the result", () => /326\s*Generated/.test(text(window_)));
    expect(text(window_)).toContain("/home/you/out/aqua-menu");
    // The notes, one block for each kind, warnings first.
    const notes = all("[data-note]", window_);
    expect(notes.map((node) => node.getAttribute("data-note"))).toEqual([
      "unknownSource",
      "trademark",
      "fontNotInstalled",
      "symbolSetFallback",
    ]);
    expect(text(notes[0])).toContain("Picture of unknown source · 1 button");
    expect(text(notes[2])).toContain("Font not installed · 2 buttons");
    expect(text(notes[2])).toContain("Pusab");
    expect(notes[3].className).toContain("is-info");
    expect(engine.listeners.has("menu-maker-progress")).toBe(false);

    await click(button("Open Folder", window_));
    expect(engine.opened).toEqual(["/home/you/out/aqua-menu"]);
    await click(button("Done", window_));
    expect(hasDialog("generate")).toBe(false);
  });

  it("asks for every quality by leaving them out, and for a new folder by naming none", async () => {
    const run = heldRun();
    await render();
    const window_ = await openRun();
    await click(button("Generate", window_));
    await until("the run", () => run.requests.length === 1);
    expect(run.requests[0].qualities).toEqual([]);
    expect(run.requests[0].outputDir).toBeUndefined();
    await run.finish({ ...REPORT, notes: [] });
    await until("the result", () => /Generated/.test(text(window_)));
    expect(all("[data-note]", window_)).toHaveLength(0);
  });

  it("says in the user's words why a run failed, and can be started again", async () => {
    const run = heldRun();
    await render();
    const window_ = await openRun();
    await click(button("Generate", window_));
    await until("the run", () => run.requests.length === 1);
    // The engine's own sentence, which the screen says in the user's language.
    await run.fail("the output folder already has files in it; choose an empty folder or a new one");

    await until("the message", () => window_.querySelector('[role="alert"]'));
    expect(text(one('[role="alert"]', window_))).toBe(
      "The output folder already has files in it. Choose an empty folder or a new one.",
    );
    await click(button("Try Again", window_));
    await until("the second run", () => run.requests.length === 2);
  });

  it("stops a run on Cancel", async () => {
    const run = heldRun();
    await render();
    const window_ = await openRun();
    await click(button("Generate", window_));
    await until("the run", () => run.requests.length === 1);

    await click(button("Cancel", window_));
    expect(callsOf("menu_maker_cancel")).toHaveLength(1);
    expect(button("Stopping…", window_).disabled).toBe(true);
    await run.fail("operation cancelled");
    await until("the message", () => window_.querySelector('[role="alert"]'));
    expect(text(one('[role="alert"]', window_))).toBe("Cancelled. Nothing was written.");
  });
});

// ---- Credits and the source ---------------------------------------------------------------------------

describe("Menu Maker: credits and Geode", () => {
  it("shows the credits a pack would carry, and the bundled symbol sets with their licenses", async () => {
    await render();
    await click(button("Credits"));
    const credits = dialog("credits");
    await until("the credits", () => /CREDITS/.test(text(one(".tm-mm-credits-text", credits))));
    expect(callsOf("menu_maker_credits_preview")).toHaveLength(1);
    expect(all("[data-note]", credits).map((node) => node.getAttribute("data-note"))).toContain("unknownSource");

    await click(button("Symbol Sets", credits));
    const sets = all("[data-set]", credits);
    expect(sets.map((node) => node.getAttribute("data-set"))).toEqual([
      "phosphor",
      "lucide",
      "tabler",
      "fontawesome",
      "game-icons",
    ]);
    // The works are named in full here, with their licenses.
    expect(text(sets[0])).toContain("Phosphor Icons");
    expect(text(sets[0])).toContain("MIT");
    expect(text(sets[4])).toContain("CC-BY-3.0");

    await click(button("Show License", sets[1]));
    await until("the license", () => /ISC License/i.test(text(credits)));
    expect(lastCall("menu_maker_symbol_license").args).toEqual({ set: "lucide" });
  });

  it("adds the sheets of Geode mods to the project as a source of its own", async () => {
    await render();
    expect(document.querySelector('.tm-mm-tree [data-scope="family:geode"]')).toBeNull();
    await click(button(/^Game Menu/));
    const source = dialog("source");
    const include = one<HTMLInputElement>('[data-section="geode"] input[type="checkbox"]', source);
    expect(include.checked).toBe(false);
    await click(include);

    await until("the mods", () => /geode\.loader/.test(text(source)));
    expect((await projectSent()).geode).toEqual({ enabled: true });
    expect(callsOf("menu_maker_discover_geode").length).toBeGreaterThan(0);
    expect(text(source)).toContain("Geode Sprites");

    await click(button("Done", source));
    await until("the Geode family", () => document.querySelector('.tm-mm-tree [data-scope="family:geode"]'));
    await click(scopeRow("family:geode"));
    await until("the mods' buttons", () => scopeTitle() === "Geode Mods");
    expect(tiles().length).toBeGreaterThan(0);
  });
});
