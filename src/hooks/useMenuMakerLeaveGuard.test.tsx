/**
 * @vitest-environment jsdom
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MenuMakerLeavePrompt } from "../components/tools/menuMaker/UnsavedChanges";
import type { MenuMakerProject } from "../domain/menuMaker";
import { initAppI18n } from "../i18n";
import type { WindowClose } from "../services/tauriWindowControls";
import {
  useMenuMakerLeaveGuard,
  type MenuMakerLeaveGuard,
  type OtherUnsavedWork,
} from "./useMenuMakerLeaveGuard";
import { useMenuMakerSession, type MenuMakerSession } from "./useMenuMakerSession";

/** What the engine was asked to save, and how it answers. */
const engine = vi.hoisted(() => ({
  saved: [] as { name: string }[],
  answer: null as null | (() => Promise<{ ok: true; value: null } | { ok: false; error: string }>),
}));

vi.mock("../services/tauriMenuMaker", async (original) => ({
  ...(await original<typeof import("../services/tauriMenuMaker")>()),
  saveMenuMakerProject: async (_kind: string, project: { name: string }) => {
    engine.saved.push(project);
    return engine.answer ? engine.answer() : { ok: true, value: null };
  },
}));

const MENU: MenuMakerProject = {
  schema: 1,
  id: "menu-1",
  name: "Aqua Menu",
  catalogVersion: "1",
  presetVersion: "1",
  createdAt: "2026-12-31T17:40:00Z",
  updatedAt: "2026-12-31T17:40:00Z",
  source: { kind: "gameInstall" },
  geode: { enabled: false },
  global: {},
  families: {},
  kinds: {},
  groups: [],
  buttons: {},
};

let listeners = new Set<() => void>();
let destroyed = 0;
let refuses = false;
const appWindow: WindowClose = {
  onCloseRequested: async (handler) => {
    listeners.add(handler);
    return () => listeners.delete(handler);
  },
  destroy: async () => {
    if (refuses) {
      throw new Error("not allowed");
    }
    destroyed += 1;
  },
};

/** Unsaved work of another tool that the app keeps (Font Maker's session). `null`: there is none. */
let other: OtherUnsavedWork | null = null;

let session: MenuMakerSession;
let guard: MenuMakerLeaveGuard;
function Shell() {
  session = useMenuMakerSession();
  guard = useMenuMakerLeaveGuard(session, appWindow, other ?? undefined);
  return <MenuMakerLeavePrompt guard={guard} />;
}

let root: Root;
let container: HTMLDivElement;

const prompt = (): HTMLElement | null => document.querySelector('[data-menu-maker-dialog="unsaved"]');
const closeWindow = (): Promise<void> => act(async () => listeners.forEach((listener) => listener()));
const button = (name: string): HTMLButtonElement => {
  const found = [...(prompt()?.querySelectorAll("button") ?? [])].find((node) => node.textContent === name);
  if (!found) {
    throw new Error(`no button ${name}`);
  }
  return found;
};
const answer = (name: string): Promise<void> => act(async () => button(name).click());
/** Whether the browser would ask before it loads the page again. */
const reloadAsks = (): boolean => !window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
const open = (): Promise<void> => act(async () => session.dispatch({ type: "open", project: MENU, saved: true }));
const rename = (name: string): Promise<void> =>
  act(async () => session.dispatch({ type: "set", project: { ...MENU, name } }));

beforeEach(async () => {
  await initAppI18n("en");
  listeners = new Set();
  destroyed = 0;
  refuses = false;
  other = null;
  engine.saved.length = 0;
  engine.answer = null;
  window.localStorage.clear();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => root.render(<Shell />));
  await open();
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe("leaving the app with unsaved changes of Menu Maker", () => {
  it("has no say in closing the window while everything is saved", async () => {
    expect(listeners.size).toBe(0);
    expect(reloadAsks()).toBe(false);

    await rename("Aqua 2");
    expect(listeners.size).toBe(1);
    expect(reloadAsks()).toBe(true);

    await act(async () => session.dispatch({ type: "undo" }));
    expect(listeners.size).toBe(0);
    expect(reloadAsks()).toBe(false);
  });

  it("holds the window open until the question is answered", async () => {
    await rename("Aqua 2");
    await closeWindow();
    expect(prompt()?.textContent).toContain("“Aqua 2” has changes that are not saved.");
    expect(destroyed).toBe(0);

    await answer("Cancel");
    expect(prompt()).toBeNull();
    expect(destroyed).toBe(0);
    expect(session.history.present?.name).toBe("Aqua 2");

    // The X clicked twice is one question.
    await closeWindow();
    await closeWindow();
    expect(document.querySelectorAll('[data-menu-maker-dialog="unsaved"]')).toHaveLength(1);
    await answer("Discard Changes");
    expect(destroyed).toBe(1);
    expect(engine.saved).toHaveLength(0);
    // The window is going: the page does not ask a second time.
    expect(reloadAsks()).toBe(false);
  });

  it("saves the menu and then closes the window", async () => {
    await rename("Aqua 2");
    await closeWindow();
    await answer("Save and Continue");
    expect(engine.saved.map((project) => project.name)).toEqual(["Aqua 2"]);
    expect(destroyed).toBe(1);
    expect(session.history.saved?.name).toBe("Aqua 2");
  });

  it("keeps the window open and says why when saving fails, and can be tried again", async () => {
    engine.answer = async () => ({ ok: false, error: "disk full" });
    await rename("Aqua 2");
    await closeWindow();
    await answer("Save and Continue");
    expect(destroyed).toBe(0);
    expect(prompt()?.querySelector('[role="alert"]')?.textContent).toContain("disk full");
    expect(listeners.size).toBe(1);

    engine.answer = null;
    await answer("Save and Continue");
    expect(destroyed).toBe(1);
  });

  it("asks nothing twice while it saves", async () => {
    let finish: () => void = () => undefined;
    engine.answer = () => new Promise((resolve) => (finish = () => resolve({ ok: true, value: null })));
    await rename("Aqua 2");
    await closeWindow();
    await answer("Save and Continue");
    expect(button("Discard Changes").disabled).toBe(true);
    await closeWindow();
    expect(destroyed).toBe(0);
    await act(async () => finish());
    expect(destroyed).toBe(1);
    expect(engine.saved).toHaveLength(1);
  });

  it("saves a menu whose name was emptied under the name it had", async () => {
    await rename("  ");
    await closeWindow();
    expect(prompt()?.textContent).toContain("“Aqua Menu” has changes that are not saved.");
    await answer("Save and Continue");
    expect(engine.saved.map((project) => project.name)).toEqual(["Aqua Menu"]);
  });

  it("still asks when the window could not be closed", async () => {
    const problem = vi.spyOn(console, "error").mockImplementation(() => undefined);
    refuses = true;
    await rename("Aqua 2");
    await closeWindow();
    await answer("Discard Changes");
    expect(problem).toHaveBeenCalled();
    expect(reloadAsks()).toBe(true);
    problem.mockRestore();
  });
});

describe("a picture of the library that is being edited", () => {
  const draft = (problem: string | null = null) => ({
    name: "Aqua ring",
    problem,
    save: vi.fn(async () => ({ ok: true as const, value: null })),
  });

  it("is asked about when another tool is opened, and the menu is not: it is kept", async () => {
    await rename("Aqua 2");
    let goesOn: boolean | null = null;
    const leave = (): Promise<void> =>
      act(async () => {
        void guard.confirmLeave({ keepsMenu: true }).then((yes) => (goesOn = yes));
      });
    await leave();
    expect(goesOn).toBe(true);

    const ring = draft();
    await act(async () => session.setDraft(ring));
    goesOn = null;
    await leave();
    expect(goesOn).toBeNull();
    expect(prompt()?.textContent).toContain("“Aqua ring” has changes");
    expect(prompt()?.textContent).not.toContain("Aqua 2");
    await answer("Save and Continue");
    expect(goesOn).toBe(true);
    expect(ring.save).toHaveBeenCalledTimes(1);
    expect(engine.saved).toHaveLength(0);
  });

  it("is saved before the menu, and not at all while something is missing", async () => {
    await rename("Aqua 2");
    await act(async () => session.setDraft(draft("Name who made it.")));
    await closeWindow();
    expect(prompt()?.textContent).toContain("“Aqua 2” has changes");
    expect(prompt()?.textContent).toContain("“Aqua ring” has changes");
    expect(prompt()?.textContent).toContain("Name who made it.");
    expect(button("Save and Continue").disabled).toBe(true);
    await answer("Cancel");

    const ring = draft();
    await act(async () => session.setDraft(ring));
    await closeWindow();
    await answer("Save and Continue");
    expect(ring.save).toHaveBeenCalledTimes(1);
    expect(engine.saved.map((project) => project.name)).toEqual(["Aqua 2"]);
    expect(destroyed).toBe(1);
  });
});

describe("unsaved work of another tool that the app keeps", () => {
  /** The other tool's own question, answered by the test. */
  const work = (unsaved: boolean) => {
    const asked: ((goOn: boolean) => void)[] = [];
    const confirmLeave = vi.fn(() => new Promise<boolean>((answer) => asked.push(answer)));
    const answerIt = (goOn: boolean): Promise<void> => act(async () => asked.shift()?.(goOn));
    return { value: { unsaved, confirmLeave } satisfies OtherUnsavedWork, confirmLeave, answerIt };
  };
  const show = (next: OtherUnsavedWork | null): Promise<void> =>
    act(async () => {
      other = next;
      root.render(<Shell />);
    });

  it("holds the window open for it, with nothing of Menu Maker unsaved", async () => {
    expect(listeners.size).toBe(0);
    const fonts = work(true);
    await show(fonts.value);
    expect(listeners.size).toBe(1);
    expect(reloadAsks()).toBe(true);

    // Menu Maker has nothing to ask: the other tool's question is the only one.
    await closeWindow();
    expect(prompt()).toBeNull();
    expect(fonts.confirmLeave).toHaveBeenCalledTimes(1);
    expect(destroyed).toBe(0);
    await fonts.answerIt(false);
    expect(destroyed).toBe(0);

    await closeWindow();
    await fonts.answerIt(true);
    expect(destroyed).toBe(1);
    expect(reloadAsks()).toBe(false);
  });

  it("lets the window go once it is saved", async () => {
    const fonts = work(true);
    await show(fonts.value);
    expect(listeners.size).toBe(1);
    await show(work(false).value);
    expect(listeners.size).toBe(0);
    expect(reloadAsks()).toBe(false);
  });

  it("is asked about after Menu Maker's own changes, and not at all when those keep the window", async () => {
    const fonts = work(true);
    await show(fonts.value);
    await rename("Aqua 2");

    await closeWindow();
    expect(prompt()?.textContent).toContain("“Aqua 2” has changes that are not saved.");
    expect(fonts.confirmLeave).not.toHaveBeenCalled();
    await answer("Cancel");
    expect(fonts.confirmLeave).not.toHaveBeenCalled();
    expect(destroyed).toBe(0);

    await closeWindow();
    await answer("Discard Changes");
    expect(fonts.confirmLeave).toHaveBeenCalledTimes(1);
    expect(destroyed).toBe(0);
    await fonts.answerIt(true);
    expect(destroyed).toBe(1);
  });

  it("changes nothing for Menu Maker when the other tool has nothing unsaved", async () => {
    const fonts = work(false);
    await show(fonts.value);
    expect(listeners.size).toBe(0);
    await rename("Aqua 2");
    await closeWindow();
    await answer("Discard Changes");
    // Asked, as every time the window goes: it answers at once when it has nothing to lose.
    expect(fonts.confirmLeave).toHaveBeenCalledTimes(1);
    await fonts.answerIt(true);
    expect(destroyed).toBe(1);
  });
});
