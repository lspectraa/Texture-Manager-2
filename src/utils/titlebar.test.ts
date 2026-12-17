import { afterEach, describe, expect, it, vi } from "vitest";
import {
  INITIAL_TITLEBAR_WINDOW_STATE,
  TITLEBAR_CONTROLS,
  TITLEBAR_TEXT_KEYS,
  applyTitleBarDataset,
  currentTitleBarPlatform,
  isTitleBarHidden,
  resolveTitleBarPlatform,
  sameTitleBarWindowState,
  showsRestoredWindowFrame,
  titleBarControlGlyph,
  titleBarControlLabel,
  titleBarText,
  type TitleBarWindowState,
} from "./titlebar";

const UA = {
  windows:
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0",
  macos:
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)",
  linux: "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15 (KHTML, like Gecko)",
  freebsd: "Mozilla/5.0 (X11; FreeBSD amd64) AppleWebKit/605.1.15 (KHTML, like Gecko)",
  android:
    "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
  ipad: "Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko)",
};

const state = (overrides: Partial<TitleBarWindowState> = {}): TitleBarWindowState => ({
  ...INITIAL_TITLEBAR_WINDOW_STATE,
  ...overrides,
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("resolveTitleBarPlatform", () => {
  it("maps Tauri desktop user agents to the matching bar", () => {
    expect(resolveTitleBarPlatform({ tauri: true, userAgent: UA.windows, queryOverride: null })).toBe(
      "windows",
    );
    expect(resolveTitleBarPlatform({ tauri: true, userAgent: UA.macos, queryOverride: null })).toBe(
      "macos",
    );
    expect(resolveTitleBarPlatform({ tauri: true, userAgent: UA.linux, queryOverride: null })).toBe(
      "linux",
    );
  });

  it("treats other Tauri desktops like Linux, matching Tauri's config target mapping", () => {
    expect(resolveTitleBarPlatform({ tauri: true, userAgent: UA.freebsd, queryOverride: null })).toBe(
      "linux",
    );
    expect(resolveTitleBarPlatform({ tauri: true, userAgent: undefined, queryOverride: null })).toBe(
      "linux",
    );
  });

  it("draws no bar on Android or iOS", () => {
    expect(resolveTitleBarPlatform({ tauri: true, userAgent: UA.android, queryOverride: null })).toBeNull();
    expect(resolveTitleBarPlatform({ tauri: true, userAgent: UA.ipad, queryOverride: null })).toBeNull();
  });

  it("ignores the ?titlebar= override inside Tauri", () => {
    expect(
      resolveTitleBarPlatform({ tauri: true, userAgent: UA.windows, queryOverride: "macos" }),
    ).toBe("windows");
    expect(
      resolveTitleBarPlatform({ tauri: true, userAgent: UA.android, queryOverride: "windows" }),
    ).toBeNull();
  });

  it("shows no bar in a plain browser unless the dev override asks for one", () => {
    expect(resolveTitleBarPlatform({ tauri: false, userAgent: UA.windows, queryOverride: null })).toBeNull();
    expect(
      resolveTitleBarPlatform({ tauri: false, userAgent: UA.linux, queryOverride: "Windows" }),
    ).toBe("windows");
    expect(resolveTitleBarPlatform({ tauri: false, userAgent: UA.linux, queryOverride: " macos " })).toBe(
      "macos",
    );
    expect(resolveTitleBarPlatform({ tauri: false, userAgent: UA.linux, queryOverride: "linux" })).toBe(
      "linux",
    );
    expect(resolveTitleBarPlatform({ tauri: false, userAgent: UA.linux, queryOverride: "off" })).toBeNull();
    expect(resolveTitleBarPlatform({ tauri: false, userAgent: UA.linux, queryOverride: "" })).toBeNull();
  });
});

describe("currentTitleBarPlatform", () => {
  it("reads the Tauri marker and user agent from the runtime", () => {
    vi.stubGlobal("window", { __TAURI_INTERNALS__: {}, location: { search: "?titlebar=macos" } });
    vi.stubGlobal("navigator", { userAgent: UA.windows });
    expect(currentTitleBarPlatform()).toBe("windows");
  });

  it("uses the query override outside Tauri", () => {
    vi.stubGlobal("window", { location: { search: "?shell=desktop&titlebar=linux" } });
    vi.stubGlobal("navigator", { userAgent: UA.windows });
    expect(currentTitleBarPlatform()).toBe("linux");
  });

  it("returns null in a browser without the override", () => {
    vi.stubGlobal("window", { location: { search: "" } });
    vi.stubGlobal("navigator", { userAgent: UA.windows });
    expect(currentTitleBarPlatform()).toBeNull();
  });
});

describe("window state helpers", () => {
  it("hides the bar only in macOS full screen", () => {
    expect(isTitleBarHidden("macos", state({ fullscreen: true }))).toBe(true);
    expect(isTitleBarHidden("macos", state())).toBe(false);
    expect(isTitleBarHidden("windows", state({ fullscreen: true }))).toBe(false);
    expect(isTitleBarHidden("linux", state({ fullscreen: true }))).toBe(false);
  });

  it("draws the restored 1 px frame on Linux only, and never when maximized", () => {
    expect(showsRestoredWindowFrame("linux", state())).toBe(true);
    expect(showsRestoredWindowFrame("linux", state({ maximized: true }))).toBe(false);
    expect(showsRestoredWindowFrame("linux", state({ fullscreen: true }))).toBe(false);
    expect(showsRestoredWindowFrame("windows", state())).toBe(false);
    expect(showsRestoredWindowFrame("macos", state())).toBe(false);
  });

  it("compares window states field by field", () => {
    expect(sameTitleBarWindowState(state(), state())).toBe(true);
    expect(sameTitleBarWindowState(state(), state({ maximized: true }))).toBe(false);
    expect(sameTitleBarWindowState(state(), state({ focused: false }))).toBe(false);
    expect(sameTitleBarWindowState(state(), state({ fullscreen: true }))).toBe(false);
  });
});

describe("applyTitleBarDataset", () => {
  it("sets and clears html data flags", () => {
    const root = { dataset: {} as DOMStringMap };
    applyTitleBarDataset("windows", false, root);
    expect(root.dataset).toEqual({ titlebar: "windows" });

    applyTitleBarDataset("macos", true, root);
    expect(root.dataset).toEqual({ titlebar: "macos", titlebarHidden: "" });

    applyTitleBarDataset("macos", false, root);
    expect(root.dataset).toEqual({ titlebar: "macos" });

    applyTitleBarDataset(null, true, root);
    expect(root.dataset).toEqual({});
  });

  it("is a no-op without a document", () => {
    expect(() => applyTitleBarDataset("windows")).not.toThrow();
  });
});

describe("controls", () => {
  it("orders the controls minimize, maximize, close", () => {
    expect(TITLEBAR_CONTROLS).toEqual(["minimize", "maximize", "close"]);
  });

  it("swaps the maximize glyph for restore while maximized", () => {
    expect(titleBarControlGlyph("maximize", false)).toBe("maximize");
    expect(titleBarControlGlyph("maximize", true)).toBe("restore");
    expect(titleBarControlGlyph("minimize", true)).toBe("minimize");
    expect(titleBarControlGlyph("close", true)).toBe("close");
  });

  it("labels the controls per SPEC §8 in English before i18n is ready", () => {
    const text = titleBarText(null);
    expect(text.productName).toBe("Texture Manager 2");
    expect(titleBarControlLabel("minimize", false, text)).toBe("Minimize");
    expect(titleBarControlLabel("maximize", false, text)).toBe("Maximize");
    expect(titleBarControlLabel("maximize", true, text)).toBe("Restore");
    expect(titleBarControlLabel("close", false, text)).toBe("Close");
  });

  it("reads every string through the translator once i18n is ready", () => {
    const text = titleBarText((key) => `<${key}>`);
    expect(text).toEqual({
      productName: `<${TITLEBAR_TEXT_KEYS.productName}>`,
      minimize: "<common:titleBar.minimize>",
      maximize: "<common:titleBar.maximize>",
      restore: "<common:titleBar.restore>",
      close: "<common:titleBar.close>",
    });
  });
});
