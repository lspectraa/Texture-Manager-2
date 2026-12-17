/**
 * @vitest-environment jsdom
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { initAppI18n } from "../../i18n";
import type { TitleBarWindowControls } from "../../services/tauriWindowControls";
import {
  TITLEBAR_ROOT_ID,
  type TitleBarPlatform,
  type TitleBarWindowState,
} from "../../utils/titlebar";
import { mountTitleBar } from "./mountTitleBar";
import { TitleBar } from "./TitleBar";

const DRAG_ATTR = "data-tauri-drag-region";

let root: Root | null = null;
let host: HTMLElement | null = null;

function fakeWindow(initial: Partial<TitleBarWindowState> = {}) {
  const state: TitleBarWindowState = { maximized: false, focused: true, fullscreen: false, ...initial };
  let resized: (() => void) | null = null;
  let focusChanged: ((focused: boolean) => void) | null = null;
  const controls: TitleBarWindowControls = {
    minimize: vi.fn(async () => undefined),
    toggleMaximize: vi.fn(async () => undefined),
    close: vi.fn(async () => undefined),
    isMaximized: vi.fn(async () => state.maximized),
    isFocused: vi.fn(async () => state.focused),
    isFullscreen: vi.fn(async () => state.fullscreen),
    onResized: vi.fn(async (handler: () => void) => {
      resized = handler;
      return () => {
        resized = null;
      };
    }),
    onFocusChanged: vi.fn(async (handler: (focused: boolean) => void) => {
      focusChanged = handler;
      return () => {
        focusChanged = null;
      };
    }),
  };
  return {
    controls,
    state,
    emitResized: () => resized?.(),
    emitFocus: (focused: boolean) => focusChanged?.(focused),
    listening: () => resized !== null && focusChanged !== null,
  };
}

async function flush(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function render(platform: TitleBarPlatform, controls: TitleBarWindowControls | null) {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => {
    root?.render(<TitleBar platform={platform} controls={controls} />);
  });
  await flush();
  return host;
}

function bar(): HTMLElement | null {
  return document.querySelector<HTMLElement>(".tm-titlebar");
}

function buttons(): HTMLButtonElement[] {
  return Array.from(document.querySelectorAll<HTMLButtonElement>(".tm-titlebar button"));
}

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  root = null;
  host?.remove();
  host = null;
  document.getElementById(TITLEBAR_ROOT_ID)?.remove();
  delete document.documentElement.dataset.titlebar;
  delete document.documentElement.dataset.titlebarHidden;
});

describe("TitleBar on Windows / Linux", () => {
  it("renders three real buttons with labels and titles, in Tab order (SPEC §8)", async () => {
    await render("windows", fakeWindow().controls);
    const controls = buttons();
    expect(controls.map((button) => button.getAttribute("aria-label"))).toEqual([
      "Minimize",
      "Maximize",
      "Close",
    ]);
    for (const button of controls) {
      expect(button.type).toBe("button");
      expect(button.title).toBe(button.getAttribute("aria-label"));
      expect(button.tabIndex).toBe(0);
    }
    expect(bar()?.textContent).toContain("Texture Manager 2");
  });

  it("puts the drag region on the bar and its non-interactive parts, never on the buttons (SPEC §6)", async () => {
    await render("windows", fakeWindow().controls);
    const titleBar = bar();
    expect(titleBar?.hasAttribute(DRAG_ATTR)).toBe(true);
    for (const selector of [
      ".tm-titlebar-lead",
      ".tm-titlebar-tab",
      ".tm-titlebar-icon",
      ".tm-titlebar-label",
      ".tm-titlebar-streak",
      ".tm-titlebar-streak-a",
      ".tm-titlebar-streak-b",
      ".tm-titlebar-streak-c",
      ".tm-titlebar-hatch",
      ".tm-titlebar-plate",
      ".tm-titlebar-plate-edge",
      ".tm-titlebar-controls",
    ]) {
      const element = titleBar?.querySelector(selector);
      expect(element, selector).not.toBeNull();
      expect(element?.getAttribute(DRAG_ATTR), selector).toBe("true");
    }
    for (const button of buttons()) {
      expect(button.hasAttribute(DRAG_ATTR)).toBe(false);
      expect(button.querySelector(`[${DRAG_ATTR}]`)).toBeNull();
    }
  });

  it("minimizes, toggles maximize and closes the window", async () => {
    const win = fakeWindow();
    await render("windows", win.controls);
    const [minimize, maximize, close] = buttons();
    act(() => minimize.click());
    act(() => maximize.click());
    act(() => close.click());
    expect(win.controls.minimize).toHaveBeenCalledTimes(1);
    expect(win.controls.toggleMaximize).toHaveBeenCalledTimes(1);
    expect(win.controls.close).toHaveBeenCalledTimes(1);
  });

  it("swaps maximize and restore from isMaximized() on resize", async () => {
    const win = fakeWindow({ maximized: true });
    await render("windows", win.controls);
    expect(buttons()[1].getAttribute("aria-label")).toBe("Restore");
    expect(bar()?.classList.contains("is-maximized")).toBe(true);

    win.state.maximized = false;
    win.emitResized();
    await flush();
    expect(buttons()[1].getAttribute("aria-label")).toBe("Maximize");
    expect(buttons()[1].title).toBe("Maximize");
    expect(bar()?.classList.contains("is-maximized")).toBe(false);
  });

  it("dims the bar when the window loses focus", async () => {
    const win = fakeWindow();
    await render("windows", win.controls);
    expect(bar()?.classList.contains("is-inactive")).toBe(false);

    act(() => win.emitFocus(false));
    expect(bar()?.classList.contains("is-inactive")).toBe(true);

    act(() => win.emitFocus(true));
    expect(bar()?.classList.contains("is-inactive")).toBe(false);
  });

  it("starts inactive when the window is not focused", async () => {
    await render("linux", fakeWindow({ focused: false }).controls);
    expect(bar()?.classList.contains("is-inactive")).toBe(true);
  });

  it("draws the restored 1 px frame on Linux only", async () => {
    const win = fakeWindow();
    await render("linux", win.controls);
    expect(document.querySelector(".tm-window-frame")).not.toBeNull();

    win.state.maximized = true;
    win.emitResized();
    await flush();
    expect(document.querySelector(".tm-window-frame")).toBeNull();
  });

  it("leaves the frame to the OS on Windows", async () => {
    await render("windows", fakeWindow().controls);
    expect(document.querySelector(".tm-window-frame")).toBeNull();
  });

  it("stays inert without a window API (browser preview)", async () => {
    await render("windows", null);
    expect(buttons()).toHaveLength(3);
    expect(() => act(() => buttons()[2].click())).not.toThrow();
  });

  it("stops listening when unmounted", async () => {
    const win = fakeWindow();
    await render("windows", win.controls);
    expect(win.listening()).toBe(true);
    act(() => root?.unmount());
    root = null;
    expect(win.listening()).toBe(false);
  });
});

describe("TitleBar on macOS", () => {
  it("draws no HTML window controls (native traffic lights)", async () => {
    await render("macos", fakeWindow().controls);
    expect(bar()?.classList.contains("tm-titlebar--macos")).toBe(true);
    expect(buttons()).toHaveLength(0);
    expect(document.querySelector(".tm-window-frame")).toBeNull();
  });

  it("hides in full screen and drops the content offset", async () => {
    const win = fakeWindow({ fullscreen: true });
    await render("macos", win.controls);
    expect(bar()).toBeNull();
    expect(document.documentElement.dataset.titlebar).toBe("macos");
    expect(document.documentElement.dataset.titlebarHidden).toBe("");

    win.state.fullscreen = false;
    win.emitResized();
    await flush();
    expect(bar()).not.toBeNull();
    expect(document.documentElement.dataset.titlebarHidden).toBeUndefined();
  });
});

describe("mountTitleBar", () => {
  it("mounts its own root ahead of the app and flags <html>", async () => {
    const app = document.createElement("div");
    app.id = "root";
    document.body.appendChild(app);
    try {
      let platform: TitleBarPlatform | null = null;
      act(() => {
        platform = mountTitleBar("windows");
      });
      await flush();
      expect(platform).toBe("windows");
      expect(document.body.firstElementChild?.id).toBe(TITLEBAR_ROOT_ID);
      expect(document.documentElement.dataset.titlebar).toBe("windows");
      expect(document.querySelectorAll(".tm-titlebar button")).toHaveLength(3);
    } finally {
      app.remove();
    }
  });

  it("does nothing where no bar is drawn", () => {
    expect(mountTitleBar(null)).toBeNull();
    expect(document.getElementById(TITLEBAR_ROOT_ID)).toBeNull();
    expect(document.documentElement.dataset.titlebar).toBeUndefined();
  });
});

describe("TitleBar text", () => {
  it("switches to the app language once i18n is ready", async () => {
    await render("windows", fakeWindow().controls);
    expect(buttons()[0].getAttribute("aria-label")).toBe("Minimize");

    await act(async () => {
      await initAppI18n("de");
    });
    await flush();
    expect(buttons().map((button) => button.getAttribute("aria-label"))).toEqual([
      "Minimieren",
      "Maximieren",
      "Schließen",
    ]);
  });
});
