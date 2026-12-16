/**
 * @vitest-environment jsdom
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  THEME_STORAGE_KEY,
  applyTheme,
  getStoredTheme,
  readDomTheme,
  resolveTheme,
  setStoredTheme,
} from "./theme";

type SchemeListener = (event: MediaQueryListEvent) => void;

function installColorScheme(matches: boolean) {
  const listeners = new Set<SchemeListener>();
  const media = {
    matches,
    addEventListener: (_type: string, listener: SchemeListener) => {
      listeners.add(listener);
    },
    removeEventListener: (_type: string, listener: SchemeListener) => {
      listeners.delete(listener);
    },
    setMatches(next: boolean) {
      media.matches = next;
      for (const listener of listeners) {
        listener({ matches: next } as MediaQueryListEvent);
      }
    },
    listenerCount: () => listeners.size,
  };
  vi.stubGlobal("matchMedia", (query: string) => {
    if (query !== "(prefers-color-scheme: light)") {
      throw new Error(`unexpected media query ${query}`);
    }
    return media;
  });
  return media;
}

afterEach(() => {
  applyTheme("dark");
  window.localStorage.clear();
  vi.unstubAllGlobals();
});

describe("system theme", () => {
  it("paints the OS scheme and follows later changes", () => {
    const scheme = installColorScheme(true);
    applyTheme("system");
    expect(readDomTheme()).toBe("light");
    expect(document.documentElement.style.colorScheme).toBe("light");

    scheme.setMatches(false);
    expect(readDomTheme()).toBe("dark");
    expect(document.documentElement.style.colorScheme).toBe("dark");
    expect(scheme.listenerCount()).toBe(1);
  });

  it("stops following the OS after a fixed theme is chosen", () => {
    const scheme = installColorScheme(false);
    applyTheme("system");
    applyTheme("light");
    scheme.setMatches(true);
    expect(readDomTheme()).toBe("light");
    expect(scheme.listenerCount()).toBe(0);
  });

  it("stores system as the preference without treating it as a painted theme", () => {
    installColorScheme(true);
    setStoredTheme("system");
    expect(getStoredTheme()).toBe("system");
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe("system");
    expect(resolveTheme("system")).toBe("light");
    expect(resolveTheme("dark")).toBe("dark");
  });
});
