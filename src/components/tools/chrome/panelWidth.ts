import { useCallback, useEffect, useState } from "react";

/** Size limits for one draggable side panel. */
export type PanelLimits = {
  /** localStorage key for the dragged width. */
  key: string;
  min: number;
  max: number;
  /** Extra cap as a fraction of the window width. Mirrored by a `vw` cap in the CSS. */
  viewportRatio?: number;
};

/**
 * Every resizable panel's limits, in one place, so the stored width (hook), the
 * handle's clamp and its ARIA range cannot drift apart. The CSS defaults and caps
 * repeat these numbers; each of those rules has a comment pointing back here.
 */
export const PANEL_LIMITS = {
  /** Report / preview rail on batch tools, Menu Recolor, and the other non-pack pages. */
  reportRail: { key: "texture-manager-2.rail-width", min: 220, max: 720, viewportRatio: 0.55 },
  /** Pack Installer metadata rail. Kept separate so it can stay wider than the report rail. */
  packRail: { key: "texture-manager-2.pack-rail-width", min: 220, max: 720, viewportRatio: 0.55 },
  /** 40% of the window keeps the canvas >= ~550px at the 1024px minimum window. */
  particleInspector: {
    key: "texture-manager-2.particle-inspector-width",
    min: 260,
    max: 560,
    viewportRatio: 0.4,
  },
  iconPlist: { key: "texture-manager-2.icon-plist-width", min: 240, max: 520 },
  /** Only resizable above 1360px; 30% keeps the middle column >= ~500px there. */
  geodePreview: {
    key: "texture-manager-2.geode-preview-width",
    min: 220,
    max: 480,
    viewportRatio: 0.3,
  },
} satisfies Record<string, PanelLimits>;

/** Arrow-key step for the resize handle; Shift+Arrow uses the large step. */
export const PANEL_KEY_STEP_PX = 16;
export const PANEL_KEY_STEP_LARGE_PX = 48;

export function clampPanelWidth(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Math.round(value)));
}

/** Largest width allowed at this window width. Never below `min`. */
export function panelWidthCap(
  limits: Pick<PanelLimits, "min" | "max" | "viewportRatio">,
  viewportWidth: number | null,
): number {
  const { min, max, viewportRatio } = limits;
  if (!viewportRatio || viewportWidth == null || !(viewportWidth > 0)) {
    return max;
  }
  return Math.max(min, Math.min(max, Math.round(viewportWidth * viewportRatio)));
}

/**
 * Width after one arrow-key step from `current`. `direction` 1 widens the panel, -1
 * narrows it; `large` is Shift. The result stays within `[min, cap]`.
 */
export function nextKeyboardWidth(
  current: number,
  direction: 1 | -1,
  large: boolean,
  min: number,
  cap: number,
): number {
  const step = large ? PANEL_KEY_STEP_LARGE_PX : PANEL_KEY_STEP_PX;
  return clampPanelWidth(current + direction * step, min, cap);
}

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
 * Remembers a dragged panel width. `width === null` means "use the CSS default" so the
 * Pack Installer can stay wider than the other rails until the user resizes it.
 * `limits === null` turns persistence off (the panel is not resizable on this shell).
 */
export function useStoredPanelWidth(limits: PanelLimits | null) {
  const storageKey = limits?.key ?? null;
  const min = limits?.min ?? 0;
  const max = limits?.max ?? Number.POSITIVE_INFINITY;
  const [width, setWidthState] = useState<number | null>(() => {
    const stored = readStoredPanelWidth(storageKey);
    return stored == null ? null : clampPanelWidth(stored, min, max);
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
      setWidthState(clampPanelWidth(value, min, max));
    },
    [min, max],
  );

  const reset = useCallback(() => {
    setWidthState(null);
  }, []);

  return { width, setWidth, reset };
}
