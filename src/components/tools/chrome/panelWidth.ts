import { useCallback, useEffect, useState } from "react";

/** Report / preview rail on batch tools, Menu Recolor, and the other non-pack pages. */
export const REPORT_RAIL_WIDTH_KEY = "texture-manager-2.rail-width";
/** Pack Installer metadata rail. Kept separate so it can stay wider than the report rail. */
export const PACK_RAIL_WIDTH_KEY = "texture-manager-2.pack-rail-width";
export const PARTICLE_INSPECTOR_WIDTH_KEY = "texture-manager-2.particle-inspector-width";
export const ICON_PLIST_WIDTH_KEY = "texture-manager-2.icon-plist-width";
export const GEODE_PREVIEW_WIDTH_KEY = "texture-manager-2.geode-preview-width";

export function readStoredPanelWidth(storageKey: string | null): number | null {
  if (!storageKey || typeof window === "undefined") {
    return null;
  }
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) {
      return null;
    }
    const value = Number(raw);
    if (!Number.isFinite(value)) {
      return null;
    }
    return Math.round(value);
  } catch {
    return null;
  }
}

/**
 * Remembers a dragged panel width. `null` means "use the CSS default" so the
 * Pack Installer can stay wider than the other rails until the user resizes it.
 */
export function useStoredPanelWidth(storageKey: string | null, min: number, max: number) {
  const [width, setWidthState] = useState<number | null>(() => {
    const stored = readStoredPanelWidth(storageKey);
    if (stored == null) {
      return null;
    }
    return Math.min(max, Math.max(min, stored));
  });

  useEffect(() => {
    if (!storageKey) {
      return;
    }
    try {
      if (width == null) {
        window.localStorage.removeItem(storageKey);
      } else {
        window.localStorage.setItem(storageKey, String(width));
      }
    } catch {
      // Ignore storage failures in restricted environments.
    }
  }, [storageKey, width]);

  const setWidth = useCallback(
    (value: number) => {
      setWidthState(Math.min(max, Math.max(min, Math.round(value))));
    },
    [min, max],
  );

  const reset = useCallback(() => {
    setWidthState(null);
  }, []);

  return { width, setWidth, reset };
}
