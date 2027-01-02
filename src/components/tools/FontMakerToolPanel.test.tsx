/**
 * @vitest-environment jsdom
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FONT_MAKER_MOCK_FULL_FOLDER, createFontMakerMock } from "../../dev/fontMakerMock";
import type { FontMakerConfig, FontMakerEntry, FontMakerGenerateRequest } from "../../domain/fontMaker";
import { MASS_FX_EFFECT_ORDER } from "../../domain/massFx";
import { useFontMakerLeaveGuard, type FontMakerLeaveGuard } from "../../hooks/useFontMakerLeaveGuard";
import { useFontMakerSession, type FontMakerSession } from "../../hooks/useFontMakerSession";
import { initAppI18n } from "../../i18n";
import { FontMakerToolPanel } from "./FontMakerToolPanel";
import { FontMakerConfigPill, FontMakerLeavePrompt } from "./fontMaker/AppParts";

/**
 * The screen runs here as it does in the desktop app: through the real command wrappers, with
 * Tauri's `invoke` answered by the stand-in engine of `src/dev/fontMakerMock` (the engine's
 * slots, presets and refusals, and a made-up list of installed fonts). Every command and its
 * arguments are kept in `engine.calls`.
 */
type Call = { command: string; args: Record<string, unknown> | undefined };

const engine = vi.hoisted(() => ({
  calls: [] as { command: string; args: Record<string, unknown> | undefined }[],
  invoke: null as null | ((command: string, args?: Record<string, unknown>) => Promise<unknown>),
  generate: null as
    | null
    | ((args: Record<string, unknown>, onProgress: (progress: unknown) => void) => Promise<unknown>),
  listeners: new Map<string, (event: { payload: unknown }) => void>(),
  opened: [] as string[],
  /** What the folder dialog answers. */
  folder: "/home/you/Packs/My fonts" as string | null,
  /** What the file dialog answers. */
  file: null as string | null,
}));

vi.mock("@tauri-apps/api/core", async (original) => ({
  ...(await original<typeof import("@tauri-apps/api/core")>()),
  invoke: async (command: string, args?: Record<string, unknown>) => {
    engine.calls.push({ command, args });
    if (command === "font_maker_generate" && engine.generate) {
      return engine.generate(args ?? {}, (payload) => engine.listeners.get("font-maker-progress")?.({ payload }));
    }
    if (command.startsWith("font_maker_") && engine.invoke) {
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
}));

vi.mock("@tauri-apps/plugin-dialog", async (original) => ({
  ...(await original<typeof import("@tauri-apps/plugin-dialog")>()),
  open: vi.fn(async () => engine.file),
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
let session: FontMakerSession;
let guard: FontMakerLeaveGuard;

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

const screen = (): HTMLElement => one('[data-testid="font-maker"]');
const bar = (name: string): HTMLButtonElement => one<HTMLButtonElement>(`[data-bar="${name}"]`, screen());
const chip = (slot: string): HTMLElement => one(`.tm-fm-chips [data-slot="${slot}"]`);
const chips = (): string[] => all(".tm-fm-chips [data-slot]").map((node) => node.getAttribute("data-slot") ?? "");
const tab = (view: "sample" | "atlas"): HTMLElement => one(`[role="tab"][data-view="${view}"]`);
const stage = (): HTMLElement => one("[data-stage]", screen());
const dialog = (name: string): HTMLElement => one(`[data-menu-maker-dialog="${name}"]`);
const hasDialog = (name: string): boolean => document.querySelector(`[data-menu-maker-dialog="${name}"]`) !== null;
const config = (): FontMakerConfig => session.history.present as FontMakerConfig;
const font = (slot: string): FontMakerEntry => config().fonts.find((entry) => entry.slot === slot) as FontMakerEntry;
const callsOf = (command: string): Call[] => engine.calls.filter((call) => call.command === command);
const last = <T,>(list: readonly T[]): T | undefined => list[list.length - 1];
const lastCall = (command: string): Call => {
  const found = last(callsOf(command));
  if (!found) {
    throw new Error(`${command} was never called`);
  }
  return found;
};
const sizeField = (): HTMLInputElement => one<HTMLInputElement>('[data-font-field="size"] .tm-sld-val input');
const fxBox = (kind: string): HTMLInputElement =>
  one<HTMLInputElement>(`[data-effects-of] [data-fx-row="${kind}"] input[type="checkbox"]`);

/** The stage shows the picture of this font, view and quality. */
async function drawn(slot: string, view: "sample" | "atlas", quality = "uhd"): Promise<void> {
  await until(`the ${view} of ${slot} at ${quality}`, () => {
    const shown = last(callsOf("font_maker_preview").filter((call) => call.args?.place === "stage"))?.args
      ?.request as { font: FontMakerEntry; view: string; quality: string } | undefined;
    return (
      shown?.font.slot === slot &&
      shown.view === view &&
      shown.quality === quality &&
      stage().getAttribute("data-stage") === view &&
      stage().querySelector("img") !== null
    );
  });
}

async function pickFont(slot: string): Promise<void> {
  await click(one("button", chip(slot)));
  await until(`${slot} being edited`, () => one("[data-font-pane]").getAttribute("data-font-pane") === slot);
}

/** Types a number into the field beside the size slider, as the user does. */
async function setSize(value: number): Promise<void> {
  const field = sizeField();
  await act(async () => {
    field.focus();
  });
  await type(field, String(value));
  await act(async () => {
    field.blur();
  });
}

/** What `App.tsx` does for Font Maker: it keeps the session while another tool is on screen. */
function Shell({ tool }: { tool: "fontMaker" | "other" }) {
  session = useFontMakerSession();
  guard = useFontMakerLeaveGuard(session);
  return (
    <>
      <FontMakerConfigPill session={session} />
      {tool === "fontMaker" ? <FontMakerToolPanel session={session} guard={guard} /> : <p data-testid="other-tool" />}
      <FontMakerLeavePrompt session={session} guard={guard} />
    </>
  );
}

async function showTool(tool: "fontMaker" | "other"): Promise<void> {
  await act(async () => {
    root?.render(<Shell tool={tool} />);
  });
}

async function render(): Promise<void> {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await showTool("fontMaker");
  await until("the screen", () => screen().getAttribute("data-status") === "ready");
  await drawn("bigFont", "sample");
}

async function saveAs(name: string): Promise<void> {
  await click(bar("save-as"));
  const window = dialog("font-maker-save-as");
  await until("the folder to save in", () => text(one("[data-save-folder]", window)).startsWith("/"));
  await type(one<HTMLInputElement>("input", window), name);
  await click(one('[data-save-as="save"]', window));
  await until("the config being saved", () => !hasDialog("font-maker-save-as"));
}

async function openRecent(name: string): Promise<void> {
  await click(bar("open"));
  const window = dialog("font-maker-open");
  await until("the recent configs", () => window.querySelector(`[data-recent="${name}"]`) !== null);
  await click(one("button", one(`[data-recent="${name}"]`, window)));
  await click(button("Open", window));
}

beforeEach(async () => {
  await initAppI18n("en");
  Element.prototype.scrollIntoView = () => undefined;
  // The desktop app: the commands go through Tauri's `invoke`.
  (window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = {};
  const standIn = createFontMakerMock();
  engine.calls.length = 0;
  engine.invoke = standIn.invoke;
  engine.generate = standIn.generate;
  engine.listeners.clear();
  engine.opened.length = 0;
  engine.folder = "/home/you/Packs/My fonts";
  engine.file = standIn.pickConfigFile();
});

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  root = null;
  container?.remove();
  container = null;
  delete (window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
});

// ---- The session --------------------------------------------------------------------------------

describe("Font Maker: the session", () => {
  it("starts with bigFont, goldFont and chatFont, and no level font", async () => {
    await render();
    expect(chips()).toEqual(["bigFont", "goldFont", "chatFont"]);
    expect(config().fonts.map((entry) => entry.size)).toEqual([128, 96, 56]);
    expect(text(one('[data-strip="untouched"]'))).toBe("gjFont01–gjFont59 untouched");
    expect(text(bar("summary"))).toBe("3 fonts · SD · HD · UHD");
    expect(screen().getAttribute("data-save-state")).toBe("new");
    expect(text(one(".tm-fm-config"))).toContain("Untitled.tm2font");
    expect(text(one(".tm-fm-config"))).toContain("Not saved yet");
    expect(text(one(".tm-fm-status"))).toContain("3 fonts in session · editing bigFont · Lilita One");
    // The size is entered at UHD, and what SD and HD get is shown.
    expect(sizeField().value).toBe("128");
    expect(text(one('[data-font-field="size"]'))).toContain("32 SD / 64 HD / 128 UHD");
    expect(text(one('[data-font-field="slot"]'))).toContain("bigFont");
    expect(text(one('[data-font-field="slot"]'))).toContain("98 characters");
  });

  it("shows the sample and the atlas of the chosen font each on its own tab, never stacked", async () => {
    await render();
    expect(all('[role="tabpanel"]')).toHaveLength(1);
    expect(tab("sample").getAttribute("aria-selected")).toBe("true");
    expect(all("[data-stage]").map((node) => node.getAttribute("data-stage"))).toEqual(["sample"]);
    expect(one<HTMLTextAreaElement>(".tm-fm-center textarea").value).toContain("LEVEL COMPLETE");

    await click(tab("atlas"));
    await drawn("bigFont", "atlas");
    expect(tab("atlas").getAttribute("aria-selected")).toBe("true");
    expect(all('[role="tabpanel"]')).toHaveLength(1);
    expect(all("[data-stage]").map((node) => node.getAttribute("data-stage"))).toEqual(["atlas"]);
    // The sample text belongs to the Sample tab.
    expect(document.querySelector(".tm-fm-center textarea")).toBeNull();
    await until("the page's file", () => text(one(".tm-fm-atlas-file")).startsWith("bigFont-uhd.png"));
    expect(text(one(".tm-fm-atlas-foot"))).toContain("Page 1 of 1");
    expect(text(one(".tm-fm-atlas-foot"))).toContain("98 characters");

    // Another font: the tab stays, and shows that font.
    await pickFont("goldFont");
    await drawn("goldFont", "atlas");
    await until("the page's file", () => text(one(".tm-fm-atlas-file")).startsWith("goldFont-uhd.png"));

    // Another quality: the file of that quality.
    await click(button("SD", one(".tm-fm-tabs")));
    await drawn("goldFont", "atlas", "sd");
    await until("the page's file", () => text(one(".tm-fm-atlas-file")).startsWith("goldFont.png"));

    await click(tab("sample"));
    await drawn("goldFont", "sample", "sd");
    expect(text(one(".tm-fm-stage-tag"))).toBe("Live preview · GD scale · SD");
    // An SD picture is shown four times as large as its pixels, so the three take the same room.
    const picture = one<HTMLImageElement>(".tm-fm-sample");
    const report = (await engine.invoke?.("font_maker_preview", {
      request: { font: font("goldFont"), quality: "sd", view: "sample" },
      place: "test",
    })) as { picture: { width: number } };
    expect(Number(picture.getAttribute("width"))).toBe(report.picture.width * 4);
  });

  it("moves between the tabs with the arrow keys", async () => {
    await render();
    tab("sample").focus();
    await act(async () => {
      tab("sample").dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    });
    await drawn("bigFont", "atlas");
    expect(document.activeElement).toBe(tab("atlas"));
    expect(tab("sample").tabIndex).toBe(-1);
  });

  it("edits one font and leaves the others as they were", async () => {
    await render();
    const before = structuredClone(config());

    await setSize(100);
    expect(font("bigFont").size).toBe(100);
    await click(fxBox("outerGlow"));
    expect(font("bigFont").style.effects.map((effect) => effect.type)).toContain("outerGlow");
    expect(text(one("[data-effects-on]"))).toBe("bigFont · 3 on");
    expect(font("goldFont")).toEqual(before.fonts[1]);
    expect(font("chatFont")).toEqual(before.fonts[2]);
    // Only the font that changed has the dot of unsaved changes.
    expect(chip("bigFont").querySelector(".tm-fm-dot")).not.toBeNull();
    expect(chip("goldFont").querySelector(".tm-fm-dot")).toBeNull();

    await pickFont("chatFont");
    expect(sizeField().value).toBe("56");
    expect(text(one("[data-effects-on]"))).toBe("chatFont · 0 on");
    await type(one<HTMLTextAreaElement>(".tm-fm-center textarea"), "hello");
    expect(font("chatFont").sampleText).toBe("hello");
    expect(font("bigFont").sampleText).toBe(before.fonts[0].sampleText);
    expect(font("goldFont")).toEqual(before.fonts[1]);
    expect(font("bigFont").size).toBe(100);

    // What the engine is asked to draw is the chosen font only.
    await drawn("chatFont", "sample");
    const sent = last(callsOf("font_maker_preview").filter((call) => call.args?.place === "stage"))?.args
      ?.request as { font: FontMakerEntry };
    expect(sent.font).toEqual(font("chatFont"));
  });

  it("gives a font the look of a starter preset and keeps its own font and text", async () => {
    await render();
    await pickFont("chatFont");
    const mine = font("chatFont");
    await click(one('[data-preset="gold"]'));
    expect(font("chatFont")).toMatchObject({
      preset: "gold",
      size: 96,
      font: mine.font,
      sampleText: mine.sampleText,
    });
    expect(font("chatFont").style.effects.map((effect) => effect.type)).toEqual([
      "stroke",
      "gradientOverlay",
      "dropShadow",
    ]);
    expect(one('[data-preset="gold"]').getAttribute("aria-pressed")).toBe("true");
    // The cards are drawn in the font being edited, in a place of their own.
    await until("the cards", () => all(".tm-fm-preset-art img").length === 4);
    const cards = callsOf("font_maker_preview").filter((call) => String(call.args?.place).startsWith("preset:"));
    expect(new Set(cards.map((call) => call.args?.place))).toEqual(
      new Set(["preset:big", "preset:gold", "preset:chat", "preset:level"]),
    );

    // One step back is the font as it was.
    await click(button("Undo"));
    expect(font("chatFont")).toEqual(mine);
    await click(button("Redo"));
    expect(font("chatFont").preset).toBe("gold");
  });

  it("offers the effects of Mass FX and no other, in their order", async () => {
    await render();
    const rows = all("[data-effects-of] .tm-fx-rows > [data-fx-row]").map((node) => node.getAttribute("data-fx-row"));
    expect([...new Set(rows)]).toEqual([...MASS_FX_EFFECT_ORDER]);
    expect(text(one('[data-effects-of] [data-fx-row="blending"]'))).toBe("Blending Options");
    expect(fxBox("stroke").checked).toBe(true);
    expect(fxBox("dropShadow").checked).toBe(true);
    expect(fxBox("satin").checked).toBe(false);

    // The page of an effect opens under its row, and its color is the app's color picker.
    await click(one(".tm-fx-row-name", one('[data-effects-of] [data-fx-row="stroke"]')));
    const page = one("[data-effects-of] .tm-fx-editor");
    expect(text(page)).toContain("Reset to Default");
    const swatch = one<HTMLButtonElement>(".tm-fx-color .tm-cp-trigger", page);
    await click(swatch);
    // Docked under the row of the color, inside the pane, as in Mass FX and Menu Maker.
    await until("the color picker", () => page.querySelector(".tm-cp") !== null);
    expect(text(one(".tm-cp-title", page))).toContain("Stroke");
    expect(all(".tm-cp")).toHaveLength(1);
  });

  it("keeps the session while another tool is on screen", async () => {
    await render();
    await setSize(90);
    await click(tab("atlas"));
    await drawn("bigFont", "atlas");
    const infoCalls = callsOf("font_maker_info").length;

    await showTool("other");
    expect(document.querySelector('[data-testid="font-maker"]')).toBeNull();
    await showTool("fontMaker");
    await until("the screen", () => screen().getAttribute("data-status") === "ready");
    expect(font("bigFont").size).toBe(90);
    expect(tab("atlas").getAttribute("aria-selected")).toBe("true");
    expect(callsOf("font_maker_info")).toHaveLength(infoCalls);
    expect(callsOf("font_maker_new_session")).toHaveLength(1);
    // The steps to undo are kept too.
    await click(button("Undo"));
    expect(font("bigFont").size).toBe(128);
  });
});

// ---- Level fonts ---------------------------------------------------------------------------------

describe("Font Maker: the level fonts", () => {
  it("adds a level font only when the user picks one, and nothing is picked for them", async () => {
    await render();
    await click(one('[data-strip="add"]'));
    const window = dialog("font-maker-add-slot");
    const slots = all('[role="radio"]', window);
    expect(slots).toHaveLength(59);
    expect(slots.filter((slot) => slot.getAttribute("aria-checked") === "true")).toEqual([]);
    expect(one<HTMLButtonElement>('[data-add-slot="add"]', window).disabled).toBe(true);
    expect(text(one('[data-add-slot="status"]', window))).toBe("No slot selected");

    await click(one('[data-slot="gjFont05"]', window));
    expect(text(one('[data-add-slot="status"]', window))).toBe("gjFont05 selected");
    await click(one('[data-add-slot="add"]', window));
    await until("the level font", () => chips().includes("gjFont05"));
    expect(hasDialog("font-maker-add-slot")).toBe(false);
    expect(chips()).toEqual(["bigFont", "goldFont", "chatFont", "gjFont05"]);
    expect(one("[data-font-pane]").getAttribute("data-font-pane")).toBe("gjFont05");
    expect(font("gjFont05")).toMatchObject({ preset: "level", size: 128 });
    expect(text(bar("summary"))).toBe("4 fonts · SD · HD · UHD");
    expect(text(one('[data-strip="untouched"]'))).toBe("Other gjFont files untouched");

    // It cannot be added twice.
    await click(one('[data-strip="add"]'));
    const again = one<HTMLButtonElement>('[data-slot="gjFont05"]', dialog("font-maker-add-slot"));
    expect(again.disabled).toBe(true);
    await click(button("Cancel", dialog("font-maker-add-slot")));

    // And it can be taken out again. The three main fonts cannot.
    expect(chip("bigFont").querySelector(".tm-fm-slot-remove")).toBeNull();
    await click(one(".tm-fm-slot-remove", chip("gjFont05")));
    expect(chips()).toEqual(["bigFont", "goldFont", "chatFont"]);
    expect(one("[data-font-pane]").getAttribute("data-font-pane")).toBe("bigFont");
  });
});

// ---- Generating ----------------------------------------------------------------------------------

describe("Font Maker: generating", () => {
  it("writes exactly eighteen files for a new session, and no level font", async () => {
    await render();
    await click(bar("generate"));
    const window = dialog("font-maker-generate");
    expect(text(one(".tm-mm-dialog-head, header", window))).toContain("Generate 3 fonts");
    expect(one("[data-files]", window).getAttribute("data-files")).toBe("18");
    const names = all("[data-files] tbody td", window)
      .map(text)
      .filter((cell) => /\.(fnt|png)$/.test(cell));
    expect(names).toHaveLength(18);
    expect(names.filter((name) => name.startsWith("gjFont"))).toEqual([]);
    expect(names).toContain("bigFont-uhd.fnt");
    expect(names).toContain("chatFont.png");
    expect(text(one('[data-generate="untouched"]', window))).toBe(
      "gjFont01–gjFont59 are not in this session and will not be written.",
    );
    expect(all("[data-sum]", window).map((node) => node.getAttribute("data-sum"))).toEqual([
      "bigFont",
      "goldFont",
      "chatFont",
    ]);
    expect(text(one('[data-sum="goldFont"]', window))).toContain("24 SD / 48 HD / 96 UHD");
    // A new folder of Font Maker's own is what is chosen; nothing is written into a pack.
    const places = all<HTMLInputElement>('input[type="radio"]', window);
    expect(places).toHaveLength(2);
    expect(places[0].checked).toBe(true);
    expect(text(window)).not.toMatch(/apply to pack/i);

    await click(one('[data-generate="start"]', window));
    await until("the run", () => window.querySelector('[data-generate="report"]') !== null, 15_000);
    const request = lastCall("font_maker_generate").args?.request as FontMakerGenerateRequest;
    expect(request.config.fonts.map((entry) => entry.slot)).toEqual(["bigFont", "goldFont", "chatFont"]);
    expect(request.outputDir).toBeUndefined();
    const report = one('[data-generate="report"]', window);
    expect(text(one(".tm-mm-stats", report))).toContain("18");
    expect(text(report)).toContain("/font-maker/output/");
    expect(text(report)).toContain("font-maker-provenance.json");

    await click(button("Open Folder", window));
    expect(engine.opened).toHaveLength(1);
    expect(engine.opened[0]).toContain("/font-maker/output/");
    await click(one('[data-generate="done"]', window));
    expect(hasDialog("font-maker-generate")).toBe(false);
    // A run is not a save: the session is as unsaved as it was.
    expect(screen().getAttribute("data-save-state")).toBe("new");
  });

  it("writes a level font that was added, into the folder the user chose", async () => {
    await render();
    await click(one('[data-strip="add"]'));
    await click(one('[data-slot="gjFont12"]', dialog("font-maker-add-slot")));
    await click(one('[data-add-slot="add"]', dialog("font-maker-add-slot")));
    await until("the level font", () => chips().includes("gjFont12"));

    await click(bar("generate"));
    const window = dialog("font-maker-generate");
    expect(one("[data-files]", window).getAttribute("data-files")).toBe("24");
    expect(text(one('[data-generate="untouched"]', window))).toBe(
      "The other numbered fonts (gjFont) are not in this session and will not be written.",
    );
    // The other place: a folder of the user's, which is asked for at once.
    await click(all<HTMLInputElement>('input[type="radio"]', window)[1]);
    await until("the folder", () => text(window).includes("/home/you/Packs/My fonts"));
    expect(all<HTMLInputElement>('input[type="radio"]', window)[1].checked).toBe(true);
    // Not choosing one keeps the folder that was chosen.
    engine.folder = null;
    await click(button("Choose Folder…", window));
    expect(text(window)).toContain("/home/you/Packs/My fonts");
    await click(one('[data-generate="start"]', window));
    await until("the run", () => window.querySelector('[data-generate="report"]') !== null, 15_000);
    const request = lastCall("font_maker_generate").args?.request as FontMakerGenerateRequest;
    expect(request.outputDir).toBe("/home/you/Packs/My fonts");
    expect(request.config.fonts.map((entry) => entry.slot)).toEqual(["bigFont", "goldFont", "chatFont", "gjFont12"]);
    expect(text(one(".tm-mm-stats", window))).toContain("24");
  });

  it("says in the user's words why a run was refused, and lets them choose again", async () => {
    await render();
    engine.folder = FONT_MAKER_MOCK_FULL_FOLDER;
    await click(bar("generate"));
    const window = dialog("font-maker-generate");
    await click(all<HTMLInputElement>('input[type="radio"]', window)[1]);
    await until("the folder", () => text(window).includes(FONT_MAKER_MOCK_FULL_FOLDER));
    await click(one('[data-generate="start"]', window));
    await until("the refusal", () => window.querySelector('[role="alert"]') !== null);
    expect(text(one('[role="alert"]', window))).toBe(
      "The output folder already has files in it. Choose an empty folder or a new one.",
    );
    // Back at the choice, with the button to start again.
    expect(one<HTMLButtonElement>('[data-generate="start"]', window).disabled).toBe(false);
  });
});

// ---- Config files --------------------------------------------------------------------------------

describe("Font Maker: config files", () => {
  it("saves the whole session and restores every font and setting when it is opened again", async () => {
    await render();
    await setSize(100);
    await click(fxBox("outerGlow"));
    await pickFont("goldFont");
    await type(one<HTMLTextAreaElement>(".tm-fm-center textarea"), "New Best 100%");
    await click(one('[data-strip="add"]'));
    await click(one('[data-slot="gjFont05"]', dialog("font-maker-add-slot")));
    await click(one('[data-add-slot="add"]', dialog("font-maker-add-slot")));
    await until("the level font", () => chips().includes("gjFont05"));
    const made = structuredClone(config());
    expect(screen().getAttribute("data-save-state")).toBe("unsaved");
    expect(text(one(".tm-fm-config"))).toContain("Unsaved changes");

    // Saving has no file yet: Save asks for one, as Save As does.
    await click(bar("save"));
    expect(hasDialog("font-maker-save-as")).toBe(true);
    await click(button("Cancel", dialog("font-maker-save-as")));
    await saveAs("neon-harbor");
    const saved = lastCall("font_maker_save_config").args as { path: string; config: FontMakerConfig; replace: boolean };
    expect(saved.path.endsWith("/neon-harbor.tm2font")).toBe(true);
    expect(saved.replace).toBe(false);
    expect(saved.config).toEqual(made);
    expect(screen().getAttribute("data-save-state")).toBe("saved");
    expect(text(one(".tm-fm-config"))).toContain("neon-harbor.tm2font");
    expect(text(one(".tm-fm-config"))).toContain("Saved");
    expect(bar("save").disabled).toBe(true);
    // Saving is not generating.
    expect(callsOf("font_maker_generate")).toEqual([]);

    // A new session takes its place without a question: everything is saved.
    await click(bar("new"));
    await until("the new session", () => chips().length === 3 && font("bigFont").size === 128);
    expect(hasDialog("font-maker-unsaved")).toBe(false);
    expect(screen().getAttribute("data-save-state")).toBe("new");

    await openRecent("neon-harbor.tm2font");
    await until("the config", () => chips().length === 4);
    expect(config()).toEqual(made);
    expect(screen().getAttribute("data-save-state")).toBe("saved");
    expect(font("bigFont").size).toBe(100);
    expect(font("bigFont").style.effects.map((effect) => effect.type)).toContain("outerGlow");
    expect(font("goldFont").sampleText).toBe("New Best 100%");
    expect(chips()).toEqual(["bigFont", "goldFont", "chatFont", "gjFont05"]);

    // A change, then Save: the same file, without a question.
    await setSize(110);
    await click(bar("save"));
    await until("the save", () => screen().getAttribute("data-save-state") === "saved");
    const again = lastCall("font_maker_save_config").args as { path: string; replace: boolean };
    expect(again).toMatchObject({ path: saved.path.replace(/(\.tm2font)?$/, ".tm2font"), replace: true });
  });

  it("asks before a config replaces a file that is already there", async () => {
    await render();
    await click(bar("save-as"));
    const window = dialog("font-maker-save-as");
    await until("the folder to save in", () => text(one("[data-save-folder]", window)).startsWith("/"));
    await type(one<HTMLInputElement>("input", window), "aurora-pack");
    await click(one('[data-save-as="save"]', window));
    await until("the question", () => window.querySelector('[data-save-as="replace"]') !== null);
    expect(text(window)).toContain("“aurora-pack.tm2font” is already in this folder.");
    expect(screen().getAttribute("data-save-state")).toBe("new");

    expect(callsOf("font_maker_save_config").map((call) => call.args?.replace)).toEqual([false]);

    // Another name is no question any more, and the name again is asked about again.
    await type(one<HTMLInputElement>("input", window), "aurora-pack-2");
    expect(window.querySelector('[data-save-as="replace"]')).toBeNull();
    await type(one<HTMLInputElement>("input", window), "aurora-pack");
    await click(one('[data-save-as="save"]', window));
    await until("the question", () => window.querySelector('[data-save-as="replace"]') !== null);
    await click(one('[data-save-as="replace"]', window));
    await until("the config being saved", () => !hasDialog("font-maker-save-as"));
    expect(lastCall("font_maker_save_config").args).toMatchObject({ replace: true });
    expect(text(one(".tm-fm-config"))).toContain("aurora-pack.tm2font");
  });

  it("does not take a name a file cannot have", async () => {
    await render();
    await click(bar("save-as"));
    const window = dialog("font-maker-save-as");
    await until("the folder to save in", () => text(one("[data-save-folder]", window)).startsWith("/"));
    const save = (): HTMLButtonElement => one<HTMLButtonElement>('[data-save-as="save"]', window);
    await type(one<HTMLInputElement>("input", window), "a/b");
    expect(save().disabled).toBe(true);
    expect(one<HTMLInputElement>("input", window).getAttribute("aria-invalid")).toBe("true");
    expect(text(one(".tm-fld-hint.is-warning", window))).toContain("A file name cannot have");
    await type(one<HTMLInputElement>("input", window), "  ");
    expect(save().disabled).toBe(true);
    await type(one<HTMLInputElement>("input", window), "fine");
    expect(save().disabled).toBe(false);
    expect(callsOf("font_maker_save_config")).toEqual([]);
  });

  it("asks about unsaved changes before a new session: cancel keeps them, don't save drops them", async () => {
    await render();
    await setSize(100);
    await click(bar("new"));
    const ask = dialog("font-maker-unsaved");
    expect(text(ask)).toContain("Save changes before starting a new config?");
    expect(text(ask)).toContain("This session was never saved. It has changes in bigFont.");
    expect(text(ask)).toContain("gjFont01–gjFont59 are not included.");
    expect(all("button", ask).map(text).filter(Boolean)).toEqual(["Cancel", "Don't Save", "Save"]);

    await click(button("Cancel", ask));
    expect(hasDialog("font-maker-unsaved")).toBe(false);
    expect(font("bigFont").size).toBe(100);
    expect(callsOf("font_maker_new_session")).toHaveLength(1);

    await click(bar("new"));
    await click(one('[data-unsaved="discard"]', dialog("font-maker-unsaved")));
    await until("the new session", () => font("bigFont").size === 128);
    expect(callsOf("font_maker_new_session")).toHaveLength(2);
    expect(callsOf("font_maker_save_config")).toEqual([]);
    expect(screen().getAttribute("data-save-state")).toBe("new");
  });

  it("saves first when asked to, giving a session that has no file one", async () => {
    await render();
    await setSize(100);
    const made = structuredClone(config());
    await click(bar("new"));
    await click(one('[data-unsaved="save"]', dialog("font-maker-unsaved")));
    // It was never saved: where to?
    const window = dialog("font-maker-save-as");
    await until("the folder to save in", () => text(one("[data-save-folder]", window)).startsWith("/"));
    // Not choosing a file goes back to the question, and nothing is lost.
    await click(button("Cancel", window));
    expect(hasDialog("font-maker-unsaved")).toBe(true);
    expect(font("bigFont").size).toBe(100);

    await click(one('[data-unsaved="save"]', dialog("font-maker-unsaved")));
    await until("the folder to save in", () => text(one("[data-save-folder]", dialog("font-maker-save-as"))).startsWith("/"));
    await type(one<HTMLInputElement>("input", dialog("font-maker-save-as")), "kept");
    await click(one('[data-save-as="save"]', dialog("font-maker-save-as")));
    await until("the new session", () => font("bigFont").size === 128 && !hasDialog("font-maker-unsaved"));
    expect((lastCall("font_maker_save_config").args as { config: FontMakerConfig }).config).toEqual(made);
    expect(screen().getAttribute("data-save-state")).toBe("new");

    // With a file, Save in the question writes to it and goes on.
    await openRecent("kept.tm2font");
    await until("the config", () => font("bigFont").size === 100);
    await setSize(105);
    await click(bar("open"));
    await until("the recent configs", () => dialog("font-maker-open").querySelector('[data-recent="aurora-pack.tm2font"]'));
    await click(one("button", one('[data-recent="aurora-pack.tm2font"]', dialog("font-maker-open"))));
    await click(button("Open", dialog("font-maker-open")));
    expect(text(dialog("font-maker-unsaved"))).toContain("Save changes before opening another config?");
    expect(text(dialog("font-maker-unsaved"))).toContain("“kept.tm2font” has changes that are not saved in bigFont.");
    await click(one('[data-unsaved="save"]', dialog("font-maker-unsaved")));
    await until("the other config", () => font("bigFont").font.family === "Titan One");
    const written = lastCall("font_maker_save_config").args as { path: string; config: FontMakerConfig; replace: boolean };
    expect(written.path.endsWith("/kept.tm2font")).toBe(true);
    expect(written.replace).toBe(true);
    expect(written.config.fonts[0].size).toBe(105);
  });

  it("keeps the window of Open when the user keeps their session, and says why a file is not opened", async () => {
    await render();
    await setSize(100);
    await click(bar("open"));
    const window = dialog("font-maker-open");
    await until("the recent configs", () => window.querySelector('[data-recent="aurora-pack.tm2font"]') !== null);
    expect(button("Open", window).disabled).toBe(true);
    await click(one("button", one('[data-recent="aurora-pack.tm2font"]', window)));
    await click(button("Open", window));
    await click(button("Cancel", dialog("font-maker-unsaved")));
    expect(hasDialog("font-maker-open")).toBe(true);
    expect(font("bigFont").size).toBe(100);

    // A file that is no config: the refusal is said in the window.
    engine.file = "/home/you/Downloads/notes.tm2font";
    await click(button("Choose File…", window));
    await click(one('[data-unsaved="discard"]', dialog("font-maker-unsaved")));
    await until("the refusal", () => window.querySelector('[role="alert"]') !== null);
    expect(text(one('[role="alert"]', window))).toBe("This file is not a Font Maker config.");
    expect(font("bigFont").size).toBe(100);

    // A config taken out of the list stays on the disk.
    await click(button(/^Remove level-fonts\.tm2font from this list/, window));
    await until("the list", () => window.querySelector('[data-recent="level-fonts.tm2font"]') === null);
    expect(lastCall("font_maker_forget_recent").args?.path).toContain("level-fonts.tm2font");
  });
});

// ---- A font that is not installed ----------------------------------------------------------------

describe("Font Maker: a font that is not installed", () => {
  async function openShared(): Promise<void> {
    await render();
    await click(bar("open"));
    await click(button("Choose File…", dialog("font-maker-open")));
    await until("the question about the font", () => hasDialog("font-maker-missing"));
  }

  it("warns, offers a replacement, and changes nothing but the font", async () => {
    await openShared();
    const window = dialog("font-maker-missing");
    expect(text(window)).toContain("A font in this config is missing");
    expect(text(one('[role="alert"]', window))).toBe("bigFont uses “Baloo 2”, which is not installed on this computer.");
    expect(text(window)).toContain("goldFont, chatFont open normally.");
    const before = structuredClone(font("bigFont"));
    expect(before).toMatchObject({ size: 120, preset: null, font: { family: "Baloo 2", weight: 800 } });
    // What the slot would start with in a new session.
    await until("the replacement", () => text(one('[data-missing="replacement"]', window)) === "Lilita One");
    expect(lastCall("font_maker_slot_entry").args).toEqual({ slot: "bigFont" });

    await click(one('[data-missing="use"]', window));
    expect(hasDialog("font-maker-missing")).toBe(false);
    expect(font("bigFont").font.family).toBe("Lilita One");
    expect({ ...font("bigFont"), font: before.font }).toEqual(before);
    // The replacement is a change to the config, which its file does not have.
    expect(screen().getAttribute("data-save-state")).toBe("unsaved");
    await drawn("bigFont", "sample");
  });

  it("leaves the font as not installed when the user chooses later, and does not generate it", async () => {
    await openShared();
    await click(one('[data-missing="later"]', dialog("font-maker-missing")));
    expect(hasDialog("font-maker-missing")).toBe(false);
    expect(text(chip("bigFont"))).toContain("Not installed");
    expect(stage().getAttribute("data-stage")).toBe("missing");
    expect(text(stage())).toContain("bigFont uses “Baloo 2”, which is not installed on this computer.");
    expect(one("[data-font-action]").getAttribute("data-font-action")).toBe("replace");
    expect(screen().getAttribute("data-save-state")).toBe("saved");
    // Nothing of it is asked of the engine, which could only refuse.
    const asked = callsOf("font_maker_preview").filter(
      (call) => (call.args?.request as { font: FontMakerEntry }).font.font.family === "Baloo 2",
    );
    expect(asked).toEqual([]);

    await click(bar("generate"));
    const window = dialog("font-maker-generate");
    expect(text(one('[data-generate-missing="bigFont"]', window))).toBe(
      "bigFont uses “Baloo 2”, which is not installed on this computer. Replace the font before you generate.",
    );
    expect(one<HTMLButtonElement>('[data-generate="start"]', window).disabled).toBe(true);
    await click(button("Close", window));
    expect(callsOf("font_maker_generate")).toEqual([]);

    // Replace… on the stage asks again; the fonts that are installed are drawn as always.
    await click(button("Replace…", stage()));
    const again = dialog("font-maker-missing");
    // Until the replacement is known there is nothing to use.
    expect(one<HTMLButtonElement>('[data-missing="use"]', again).disabled).toBe(true);
    await until("the replacement", () => text(one('[data-missing="replacement"]', again)) === "Lilita One");
    await click(one('[data-missing="use"]', again));
    await drawn("bigFont", "sample");
    await click(bar("generate"));
    expect(one<HTMLButtonElement>('[data-generate="start"]', dialog("font-maker-generate")).disabled).toBe(false);
  });

  it("lets the user choose the replacement among the fonts of the computer", async () => {
    await openShared();
    const window = dialog("font-maker-missing");
    await click(button("Choose Font…", window));
    const fonts = dialog("font-maker-fonts");
    expect(all("[data-font]", fonts).map((node) => node.getAttribute("data-font"))).toEqual([
      "DejaVu Sans",
      "DejaVu Sans Mono",
      "DejaVu Serif",
      "Fredoka",
      "Lilita One",
      "Titan One",
    ]);
    await type(one<HTMLInputElement>('input[type="search"], input', fonts), "titan");
    expect(all("[data-font]", fonts).map((node) => node.getAttribute("data-font"))).toEqual(["Titan One"]);
    await click(one('[data-font="Titan One"]', fonts));
    expect(hasDialog("font-maker-fonts")).toBe(false);
    expect(text(one('[data-missing="replacement"]', window))).toBe("Titan One");
    await click(one('[data-missing="use"]', window));
    expect(font("bigFont").font.family).toBe("Titan One");
    expect(font("bigFont").size).toBe(120);
  });
});
