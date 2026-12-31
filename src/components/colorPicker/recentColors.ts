import { useSyncExternalStore } from "react";
import { normalizeHexColor } from "../../domain/color";

/** Where the recent colours are kept on this device. */
export const RECENT_COLORS_STORAGE_KEY = "tm2.recentColors";
export const MAX_RECENT_COLORS = 12;

const listeners = new Set<() => void>();
let recent: readonly string[] | null = null;

/** What the storage holds, without anything that is not a colour. */
function readStored(): string[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(RECENT_COLORS_STORAGE_KEY) ?? "[]");
    const colors = (Array.isArray(stored) ? stored : []).flatMap((entry) => {
      const hex = typeof entry === "string" ? normalizeHexColor(entry) : null;
      return hex ? [hex] : [];
    });
    return [...new Set(colors)].slice(0, MAX_RECENT_COLORS);
  } catch {
    return [];
  }
}

/** The colours used last, newest first. Every colour picker of the app shares them. */
export function recentColors(): readonly string[] {
  recent ??= readStored();
  return recent;
}

/** Puts a finished colour at the front of the list. */
export function recordRecentColor(color: string): void {
  const hex = normalizeHexColor(color);
  if (!hex || recentColors()[0] === hex) {
    return;
  }
  recent = [hex, ...recentColors().filter((entry) => entry !== hex)].slice(0, MAX_RECENT_COLORS);
  try {
    localStorage.setItem(RECENT_COLORS_STORAGE_KEY, JSON.stringify(recent));
  } catch {
    // Storage full or unavailable: the list still lives for this session.
  }
  for (const listener of listeners) {
    listener();
  }
}

/** Reads the storage again, as a new start of the app does. */
export function reloadRecentColorsForTests(): void {
  recent = null;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useRecentColors(): readonly string[] {
  return useSyncExternalStore(subscribe, recentColors);
}
