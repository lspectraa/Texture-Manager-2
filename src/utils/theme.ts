/** Shared with settings domain — keep in sync with `AppTheme` in `domain/settings.ts`. */

/** Theme actually painted on `documentElement`. */
export type ResolvedTheme = "dark" | "light";

/** Saved preference. `system` follows the OS color scheme. */
export type ThemeMode = ResolvedTheme | "system";

/** Alias used by settings / Tauri services. */
export type AppTheme = ThemeMode;

/** localStorage fallback when settings backend is unavailable or not yet loaded. */
export const THEME_STORAGE_KEY = "tm2.theme";

const SYSTEM_COLOR_SCHEME_QUERY = "(prefers-color-scheme: light)";

export function isResolvedTheme(value: unknown): value is ResolvedTheme {
  return value === "dark" || value === "light";
}

export function isThemeMode(value: unknown): value is ThemeMode {
  return isResolvedTheme(value) || value === "system";
}

export function isAppTheme(value: unknown): value is AppTheme {
  return isThemeMode(value);
}

export function getStoredTheme(): ThemeMode | null {
  try {
    const raw = window.localStorage.getItem(THEME_STORAGE_KEY);
    return isThemeMode(raw) ? raw : null;
  } catch {
    return null;
  }
}

export function setStoredTheme(theme: ThemeMode): void {
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    // Ignore quota / private-mode failures.
  }
}

function systemColorScheme(): MediaQueryList | null {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return null;
  }
  return window.matchMedia(SYSTEM_COLOR_SCHEME_QUERY);
}

/** `system` tracks the OS. An unsupported query falls back to dark. */
export function resolveTheme(theme: ThemeMode): ResolvedTheme {
  if (theme !== "system") {
    return theme;
  }
  return systemColorScheme()?.matches ? "light" : "dark";
}

function paintTheme(theme: ResolvedTheme): void {
  const root = document.documentElement;
  root.dataset.theme = theme;
  root.style.colorScheme = theme;
}

let systemScheme: MediaQueryList | null = null;
let systemSchemeListener: ((event: MediaQueryListEvent) => void) | null = null;

function stopFollowingSystem(): void {
  if (systemScheme && systemSchemeListener) {
    systemScheme.removeEventListener("change", systemSchemeListener);
  }
  systemScheme = null;
  systemSchemeListener = null;
}

function followSystem(): void {
  stopFollowingSystem();
  const scheme = systemColorScheme();
  if (!scheme) {
    return;
  }
  const onChange = (event: MediaQueryListEvent): void => {
    paintTheme(event.matches ? "light" : "dark");
  };
  scheme.addEventListener("change", onChange);
  systemScheme = scheme;
  systemSchemeListener = onChange;
}

/**
 * Apply a theme preference to the document root.
 * `data-theme` is always the resolved `"dark"` or `"light"` so existing
 * tokens keep working. `system` repaints when the OS color scheme changes.
 * Does not persist — Settings should call `setStoredTheme` (and/or save via Tauri).
 */
export function applyTheme(theme: ThemeMode): void {
  paintTheme(resolveTheme(theme));
  if (theme === "system") {
    followSystem();
    return;
  }
  stopFollowingSystem();
}

export function readDomTheme(): ResolvedTheme {
  const raw = document.documentElement.dataset.theme;
  return isResolvedTheme(raw) ? raw : "dark";
}

/**
 * Resolve preference for first paint: localStorage `tm2.theme`, else dark.
 * Settings UI can later call `applyTheme` + `setStoredTheme` when backend theme loads.
 */
export function initTheme(): ThemeMode {
  const theme = getStoredTheme() ?? "dark";
  applyTheme(theme);
  return theme;
}
