/**
 * Custom title bar (tm2-003, locked design FINAL B2-b).
 *
 * - Windows / Linux: the window has no native decorations (`src-tauri/tauri.{windows,linux}.conf.json`),
 *   so the HTML bar draws minimize / maximize-restore / close.
 * - macOS: native traffic lights over an Overlay title bar (`src-tauri/tauri.macos.conf.json`); the HTML bar
 *   only paints the angular surface and hides in full screen.
 * - Android (and iOS): no custom bar; behaviour unchanged.
 */
import enCommon from "../i18n/locales/en/common";
import { isTauriRuntime } from "./platform";

export type TitleBarPlatform = "windows" | "linux" | "macos";

/** Bar height in CSS px (SPEC §2). Mirrored by `--tm-titlebar-h` in `styles/titlebar.css`. */
export const TITLEBAR_HEIGHT_PX = 36;

/** Host element for the title bar's own React root (mounted before the app so it exists during boot). */
export const TITLEBAR_ROOT_ID = "tm-titlebar-root";

/** Dev/review only: `?titlebar=windows|linux|macos` previews the bar in a plain browser. Ignored inside Tauri. */
export const TITLEBAR_QUERY_PARAM = "titlebar";

const TITLEBAR_PLATFORMS: readonly TitleBarPlatform[] = ["windows", "linux", "macos"];

export type TitleBarEnvironment = {
  /** Running inside the Tauri webview. */
  tauri: boolean;
  userAgent: string | undefined;
  /** Raw `?titlebar=` value, or null. */
  queryOverride: string | null;
};

function parseTitleBarPlatform(value: string | null): TitleBarPlatform | null {
  const normalized = value?.trim().toLowerCase() ?? "";
  return (TITLEBAR_PLATFORMS as readonly string[]).includes(normalized)
    ? (normalized as TitleBarPlatform)
    : null;
}

/**
 * Which title bar variant to draw, or null for none.
 *
 * Inside Tauri the platform must match the per-OS window config, so it follows Tauri's own
 * config-target mapping: Windows, macOS, Android/iOS (no bar), everything else is "linux"
 * (Tauri applies `tauri.linux.conf.json` to Linux and the BSDs alike).
 */
export function resolveTitleBarPlatform(env: TitleBarEnvironment): TitleBarPlatform | null {
  if (!env.tauri) {
    return parseTitleBarPlatform(env.queryOverride);
  }
  const userAgent = env.userAgent ?? "";
  if (/android/i.test(userAgent) || /iPhone|iPad|iPod/i.test(userAgent)) {
    return null;
  }
  if (/Windows/i.test(userAgent)) {
    return "windows";
  }
  if (/Mac OS X|Macintosh/i.test(userAgent)) {
    return "macos";
  }
  return "linux";
}

/** Title bar variant for the current runtime. */
export function currentTitleBarPlatform(): TitleBarPlatform | null {
  const root = typeof globalThis === "undefined" ? undefined : globalThis;
  const win = (root as { window?: { location?: { search?: string } } } | undefined)?.window;
  const nav = (root as { navigator?: { userAgent?: string } } | undefined)?.navigator;
  const search = win?.location?.search ?? "";
  return resolveTitleBarPlatform({
    tauri: isTauriRuntime(),
    userAgent: nav?.userAgent,
    queryOverride: new URLSearchParams(search).get(TITLEBAR_QUERY_PARAM),
  });
}

export type TitleBarWindowState = {
  maximized: boolean;
  focused: boolean;
  fullscreen: boolean;
};

export const INITIAL_TITLEBAR_WINDOW_STATE: TitleBarWindowState = {
  maximized: false,
  focused: true,
  fullscreen: false,
};

export function sameTitleBarWindowState(a: TitleBarWindowState, b: TitleBarWindowState): boolean {
  return a.maximized === b.maximized && a.focused === b.focused && a.fullscreen === b.fullscreen;
}

/** SPEC §2 / §6: the custom bar is hidden in macOS full screen; Windows/Linux always show it. */
export function isTitleBarHidden(platform: TitleBarPlatform, state: TitleBarWindowState): boolean {
  return platform === "macos" && state.fullscreen;
}

/** SPEC §2: restored windows get the 1 px frame. Windows draws its own frame (undecorated shadow), Linux does not. */
export function showsRestoredWindowFrame(
  platform: TitleBarPlatform,
  state: TitleBarWindowState,
): boolean {
  return platform === "linux" && !state.maximized && !state.fullscreen;
}

type DatasetRoot = { dataset: DOMStringMap };

function documentRoot(): DatasetRoot | undefined {
  const doc = (globalThis as { document?: { documentElement?: DatasetRoot } }).document;
  return doc?.documentElement;
}

/**
 * `html[data-titlebar]` turns on the 36 px content offset (`--tm-titlebar-h`);
 * `html[data-titlebar-hidden]` turns it off again (macOS full screen).
 */
export function applyTitleBarDataset(
  platform: TitleBarPlatform | null,
  hidden = false,
  root: DatasetRoot | undefined = documentRoot(),
): void {
  if (!root) {
    return;
  }
  if (platform) {
    root.dataset.titlebar = platform;
  } else {
    delete root.dataset.titlebar;
  }
  if (platform && hidden) {
    root.dataset.titlebarHidden = "";
  } else {
    delete root.dataset.titlebarHidden;
  }
}

export type TitleBarControl = "minimize" | "maximize" | "close";
export type TitleBarGlyph = "minimize" | "maximize" | "restore" | "close";

/** Order on the bar, left to right (SPEC §2: W−138 … W). */
export const TITLEBAR_CONTROLS: readonly TitleBarControl[] = ["minimize", "maximize", "close"];

/** Glyph for a control; maximize swaps to restore while the window is maximized (SPEC §5). */
export function titleBarControlGlyph(control: TitleBarControl, maximized: boolean): TitleBarGlyph {
  if (control === "maximize") {
    return maximized ? "restore" : "maximize";
  }
  return control;
}

export type TitleBarText = {
  productName: string;
  minimize: string;
  maximize: string;
  restore: string;
  close: string;
};

/** Translation keys (namespace `common`). */
export const TITLEBAR_TEXT_KEYS: Readonly<Record<keyof TitleBarText, string>> = {
  productName: "common:productName",
  minimize: "common:titleBar.minimize",
  maximize: "common:titleBar.maximize",
  restore: "common:titleBar.restore",
  close: "common:titleBar.close",
};

/** English catalog values, used until i18n has initialized (the bar mounts before the app boots). */
const TITLEBAR_FALLBACK_TEXT: TitleBarText = {
  productName: enCommon.productName,
  ...enCommon.titleBar,
};

/** Bar text from a translator, or the English catalog when i18n is not ready yet. */
export function titleBarText(translate: ((key: string) => string) | null): TitleBarText {
  if (!translate) {
    return { ...TITLEBAR_FALLBACK_TEXT };
  }
  const text = { ...TITLEBAR_FALLBACK_TEXT };
  for (const field of Object.keys(TITLEBAR_TEXT_KEYS) as (keyof TitleBarText)[]) {
    text[field] = translate(TITLEBAR_TEXT_KEYS[field]);
  }
  return text;
}

/** aria-label / title for a control (SPEC §8: Minimize, Maximize or Restore, Close). */
export function titleBarControlLabel(
  control: TitleBarControl,
  maximized: boolean,
  text: TitleBarText,
): string {
  return text[titleBarControlGlyph(control, maximized)];
}
