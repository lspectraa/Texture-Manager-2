/**
 * @vitest-environment jsdom
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FontMakerLeavePrompt } from "../components/tools/fontMaker/AppParts";
import type { FontMakerConfig, FontMakerEntry } from "../domain/fontMaker";
import { MASS_FX_STYLE_DEFAULTS } from "../domain/massFx";
import { initAppI18n } from "../i18n";
import {
  useFontMakerLeaveGuard,
  type FontMakerLeaveGuard,
  type FontMakerLeaveReason,
} from "./useFontMakerLeaveGuard";
import { useFontMakerSession, type FontMakerSession } from "./useFontMakerSession";

type Answer = { ok: true; value: { path: string; name: string; config: unknown } } | { ok: false; unavailable: false; error: string };

/** What the engine was asked to save, and how it answers. */
const engine = vi.hoisted(() => ({
  saved: [] as { path: string; config: { fonts: { size: number }[] }; replace: boolean }[],
  answer: null as null | (() => Promise<unknown>),
}));

vi.mock("../services/tauriFontMaker", async (original) => ({
  ...(await original<typeof import("../services/tauriFontMaker")>()),
  saveFontMakerConfig: async (path: string, config: { fonts: { size: number }[] }, replace: boolean) => {
    engine.saved.push({ path, config, replace });
    return engine.answer ? engine.answer() : { ok: true, value: { path, name: path.split("/").pop(), config } };
  },
  // The window that names a file asks for the folder to offer: none here.
  listFontMakerConfigs: async () => ({ ok: true, value: { recent: [], folder: "/fonts" } }),
}));

const entry = (slot: string, size: number): FontMakerEntry => ({
  slot,
  font: { family: "Lilita One", weight: 400, italic: false },
  size,
  color: [255, 255, 255],
  preset: null,
  style: structuredClone(MASS_FX_STYLE_DEFAULTS),
  sampleText: "Sample",
  letterSpacing: 0,
  lineHeight: 110,
  baselineShift: 0,
  extraCharacters: "",
});

const CONFIG: FontMakerConfig = {
  format: "tm2-font-maker",
  schema: 1,
  id: "session-1",
  fonts: [entry("bigFont", 128), entry("goldFont", 96), entry("chatFont", 56)],
};
const FILE = { path: "/fonts/neon.tm2font", name: "neon.tm2font" };

let session: FontMakerSession;
let guard: FontMakerLeaveGuard;
function Shell() {
  session = useFontMakerSession();
  guard = useFontMakerLeaveGuard(session);
  return <FontMakerLeavePrompt session={session} guard={guard} />;
}

let root: Root;
let container: HTMLDivElement;

const prompt = (): HTMLElement | null => document.querySelector('[data-menu-maker-dialog="font-maker-unsaved"]');
const button = (name: string): HTMLButtonElement => {
  const found = [...(prompt()?.querySelectorAll("button") ?? [])].find((node) => node.textContent === name);
  if (!found) {
    throw new Error(`no button ${name}`);
  }
  return found;
};
const answer = (name: string): Promise<void> => act(async () => button(name).click());
const open = (file: typeof FILE | null): Promise<void> =>
  act(async () => session.dispatch({ type: "open", config: CONFIG, file }));
const resize = (slot: string, size: number): Promise<void> =>
  act(async () =>
    session.dispatch({
      type: "set",
      config: {
        ...(session.history.present as FontMakerConfig),
        fonts: (session.history.present as FontMakerConfig).fonts.map((font) =>
          font.slot === slot ? { ...font, size } : font,
        ),
      },
    }),
  );
/** Asks as the screen does, and keeps what is answered. */
async function leave(reason?: FontMakerLeaveReason): Promise<{ goesOn: boolean | null }> {
  const asked: { goesOn: boolean | null } = { goesOn: null };
  await act(async () => {
    void guard.confirmLeave(reason).then((yes) => (asked.goesOn = yes));
  });
  return asked;
}

beforeEach(async () => {
  await initAppI18n("en");
  engine.saved.length = 0;
  engine.answer = null;
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => root.render(<Shell />));
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe("leaving a session of Font Maker with unsaved changes", () => {
  it("asks nothing while there is no session, or nothing to lose", async () => {
    expect(guard.unsaved).toBe(false);
    expect((await leave("new")).goesOn).toBe(true);
    await open(FILE);
    expect(guard.unsaved).toBe(false);
    expect((await leave("close")).goesOn).toBe(true);
    expect(prompt()).toBeNull();

    await resize("bigFont", 100);
    expect(guard.unsaved).toBe(true);
    await act(async () => session.dispatch({ type: "undo" }));
    expect(guard.unsaved).toBe(false);
  });

  it("says what would be lost and why it asks, and waits for the answer", async () => {
    await open(FILE);
    await resize("goldFont", 90);
    await resize("chatFont", 60);
    const asked = await leave("close");
    expect(asked.goesOn).toBeNull();
    expect(prompt()?.textContent).toContain("Save changes before closing?");
    expect(prompt()?.textContent).toContain("“neon.tm2font” has changes that are not saved in goldFont, chatFont.");
    // What a new config starts with is only said when a new one is started.
    expect(prompt()?.textContent).not.toContain("A new config starts with");

    await answer("Cancel");
    expect(asked.goesOn).toBe(false);
    expect(prompt()).toBeNull();
    expect(guard.unsaved).toBe(true);

    const again = await leave("open");
    expect(prompt()?.textContent).toContain("Save changes before opening another config?");
    await answer("Don't Save");
    expect(again.goesOn).toBe(true);
    expect(engine.saved).toHaveLength(0);
  });

  it("answers the question that was asked last when it is asked twice", async () => {
    await open(FILE);
    await resize("bigFont", 100);
    const first = await leave("close");
    const second = await leave("close");
    expect(first.goesOn).toBe(false);
    expect(second.goesOn).toBeNull();
    expect(document.querySelectorAll('[data-menu-maker-dialog="font-maker-unsaved"]')).toHaveLength(1);
    await answer("Don't Save");
    expect(second.goesOn).toBe(true);
  });

  it("saves to the session's file and goes on", async () => {
    await open(FILE);
    await resize("bigFont", 100);
    const asked = await leave("close");
    await answer("Save");
    expect(asked.goesOn).toBe(true);
    expect(engine.saved).toHaveLength(1);
    expect(engine.saved[0]).toMatchObject({ path: FILE.path, replace: true });
    expect(engine.saved[0].config.fonts[0].size).toBe(100);
    expect(guard.unsaved).toBe(false);
    expect(session.history.file).toEqual(FILE);
  });

  it("stays and says why when saving fails, and can be tried again", async () => {
    engine.answer = async (): Promise<Answer> => ({
      ok: false,
      unavailable: false,
      error: "this is not a file",
    });
    await open(FILE);
    await resize("bigFont", 100);
    const asked = await leave("close");
    await answer("Save");
    expect(asked.goesOn).toBeNull();
    expect(prompt()?.querySelector('[role="alert"]')?.textContent).toBe("This is not a file.");
    expect(guard.unsaved).toBe(true);

    engine.answer = null;
    await answer("Save");
    expect(asked.goesOn).toBe(true);
  });

  it("asks nothing twice while it saves", async () => {
    let finish: () => void = () => undefined;
    engine.answer = () =>
      new Promise((resolve) => {
        finish = () => resolve({ ok: true, value: { ...FILE, config: CONFIG } });
      });
    await open(FILE);
    await resize("bigFont", 100);
    const asked = await leave("close");
    await answer("Save");
    expect(button("Don't Save").disabled).toBe(true);
    // The window's X again while the file is written: no second question, and no going on yet.
    expect((await leave("close")).goesOn).toBe(false);
    expect(asked.goesOn).toBeNull();
    await act(async () => finish());
    expect(asked.goesOn).toBe(true);
    expect(engine.saved).toHaveLength(1);
  });

  it("asks where to save a session that never had a file, and goes back to the question without one", async () => {
    // A session is only ever there with what the tool read when it opened.
    await act(async () =>
      session.setInfo({
        families: [],
        slots: [],
        presets: [],
        configExtension: "tm2font",
        limits: {
          minSize: 8,
          maxSize: 512,
          minLineHeight: 50,
          maxLineHeight: 300,
          maxLetterSpacing: 200,
          maxBaselineShift: 300,
          maxSampleChars: 300,
          maxExtraChars: 2000,
        },
      }),
    );
    await open(null);
    await resize("bigFont", 100);
    const asked = await leave("new");
    expect(prompt()?.textContent).toContain("This session was never saved. It has changes in bigFont.");
    expect(prompt()?.textContent).toContain("A new config starts with");
    await answer("Save");
    expect(guard.naming).toBe(true);
    expect(document.querySelector('[data-menu-maker-dialog="font-maker-save-as"]')).not.toBeNull();
    expect(engine.saved).toHaveLength(0);
    expect(asked.goesOn).toBeNull();

    await act(async () => guard.stopNaming());
    expect(document.querySelector('[data-menu-maker-dialog="font-maker-save-as"]')).toBeNull();
    expect(prompt()).not.toBeNull();
    expect(asked.goesOn).toBeNull();

    // Saved under the name it was given: the question is answered.
    await answer("Save");
    await act(async () => guard.named(session.history.present as FontMakerConfig, FILE));
    expect(asked.goesOn).toBe(true);
    expect(session.history.file).toEqual(FILE);
    expect(guard.unsaved).toBe(false);
    expect(prompt()).toBeNull();
  });
});
