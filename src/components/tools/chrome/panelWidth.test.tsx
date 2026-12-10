/**
 * @vitest-environment jsdom
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  PANEL_KEY_STEP_LARGE_PX,
  PANEL_KEY_STEP_PX,
  PANEL_LIMITS,
  clampPanelWidth,
  panelWidthCap,
  readStoredPanelWidth,
  useStoredPanelWidth,
  type PanelLimits,
} from "./panelWidth";

const TEST_LIMITS: PanelLimits = { key: "texture-manager-2.test-width", min: 200, max: 500 };

beforeEach(() => {
  window.localStorage.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("PANEL_LIMITS", () => {
  const entries = Object.entries(PANEL_LIMITS) as [string, PanelLimits][];

  it("has a valid range and window cap for every panel", () => {
    for (const [, limits] of entries) {
      expect(limits.min).toBeGreaterThan(0);
      expect(limits.min).toBeLessThan(limits.max);
      if (limits.viewportRatio !== undefined) {
        expect(limits.viewportRatio).toBeGreaterThan(0);
        expect(limits.viewportRatio).toBeLessThan(1);
      }
    }
  });

  it("uses unique, app-prefixed storage keys", () => {
    const keys = entries.map(([, limits]) => limits.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const key of keys) {
      expect(key.startsWith("texture-manager-2.")).toBe(true);
    }
  });

  it("keeps the large keyboard step larger than the normal step", () => {
    expect(PANEL_KEY_STEP_PX).toBeGreaterThan(0);
    expect(PANEL_KEY_STEP_LARGE_PX).toBeGreaterThan(PANEL_KEY_STEP_PX);
  });
});

describe("clampPanelWidth", () => {
  it("rounds and clamps into [min, max]", () => {
    expect(clampPanelWidth(300.6, 200, 500)).toBe(301);
    expect(clampPanelWidth(10, 200, 500)).toBe(200);
    expect(clampPanelWidth(9999, 200, 500)).toBe(500);
  });
});

describe("panelWidthCap", () => {
  const rail = { min: 220, max: 720, viewportRatio: 0.55 };

  it("caps by the window width", () => {
    expect(panelWidthCap(rail, 1024)).toBe(563);
    expect(panelWidthCap(rail, 1920)).toBe(720);
  });

  it("never drops below min", () => {
    expect(panelWidthCap(rail, 200)).toBe(220);
  });

  it("falls back to max without a ratio or a window width", () => {
    expect(panelWidthCap({ min: 220, max: 480 }, 1024)).toBe(480);
    expect(panelWidthCap(rail, null)).toBe(720);
    expect(panelWidthCap(rail, 0)).toBe(720);
  });
});

describe("readStoredPanelWidth", () => {
  it.each([
    ["", null],
    ["abc", null],
    ["Infinity", null],
    ["NaN", null],
    ["300.6", 301],
    ["280", 280],
  ])("parses %j as %j", (raw, expected) => {
    window.localStorage.setItem(TEST_LIMITS.key, raw);
    expect(readStoredPanelWidth(TEST_LIMITS.key)).toBe(expected);
  });

  it("returns null without a key", () => {
    expect(readStoredPanelWidth(null)).toBeNull();
  });

  it("returns null when storage throws", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("denied");
    });
    expect(readStoredPanelWidth(TEST_LIMITS.key)).toBeNull();
  });
});

describe("useStoredPanelWidth", () => {
  let root: Root | null = null;
  let host: HTMLDivElement | null = null;
  let latest: ReturnType<typeof useStoredPanelWidth> | null = null;

  function Probe({ limits }: { limits: PanelLimits | null }) {
    latest = useStoredPanelWidth(limits);
    return null;
  }

  function mount(limits: PanelLimits | null) {
    host = document.createElement("div");
    root = createRoot(host);
    act(() => {
      root?.render(<Probe limits={limits} />);
    });
  }

  afterEach(() => {
    act(() => {
      root?.unmount();
    });
    root = null;
    host = null;
    latest = null;
  });

  it("starts at null (CSS default) when nothing is stored", () => {
    mount(TEST_LIMITS);
    expect(latest?.width).toBeNull();
  });

  it("clamps a stored width on read", () => {
    window.localStorage.setItem(TEST_LIMITS.key, "9999");
    mount(TEST_LIMITS);
    expect(latest?.width).toBe(500);
  });

  it("clamps, rounds and persists in setWidth", () => {
    mount(TEST_LIMITS);
    act(() => {
      latest?.setWidth(120);
    });
    expect(latest?.width).toBe(200);
    expect(window.localStorage.getItem(TEST_LIMITS.key)).toBe("200");
    act(() => {
      latest?.setWidth(321.4);
    });
    expect(window.localStorage.getItem(TEST_LIMITS.key)).toBe("321");
  });

  it("removes the stored width on reset", () => {
    window.localStorage.setItem(TEST_LIMITS.key, "300");
    mount(TEST_LIMITS);
    const removeItem = vi.spyOn(Storage.prototype, "removeItem");
    act(() => {
      latest?.reset();
    });
    expect(latest?.width).toBeNull();
    expect(removeItem).toHaveBeenCalledWith(TEST_LIMITS.key);
    expect(window.localStorage.getItem(TEST_LIMITS.key)).toBeNull();
  });

  it("never touches storage when limits are null", () => {
    const setItem = vi.spyOn(Storage.prototype, "setItem");
    const removeItem = vi.spyOn(Storage.prototype, "removeItem");
    mount(null);
    act(() => {
      latest?.setWidth(300);
    });
    act(() => {
      latest?.reset();
    });
    expect(setItem).not.toHaveBeenCalled();
    expect(removeItem).not.toHaveBeenCalled();
  });
});
