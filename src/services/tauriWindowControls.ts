import type { UnlistenFn } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { isTauriRuntime } from "../utils/platform";

/**
 * Window actions and state used by the custom title bar (tm2-003).
 * The matching `core:window:allow-*` permissions live in `src-tauri/capabilities/desktop.json`.
 */
export type TitleBarWindowControls = {
  minimize: () => Promise<void>;
  toggleMaximize: () => Promise<void>;
  close: () => Promise<void>;
  isMaximized: () => Promise<boolean>;
  isFocused: () => Promise<boolean>;
  isFullscreen: () => Promise<boolean>;
  onResized: (handler: () => void) => Promise<UnlistenFn>;
  onFocusChanged: (handler: (focused: boolean) => void) => Promise<UnlistenFn>;
};

/** The current Tauri window, or null outside Tauri (browser preview: the controls do nothing). */
export function tauriWindowControls(): TitleBarWindowControls | null {
  if (!isTauriRuntime()) {
    return null;
  }
  const appWindow = getCurrentWindow();
  return {
    minimize: () => appWindow.minimize(),
    toggleMaximize: () => appWindow.toggleMaximize(),
    close: () => appWindow.close(),
    isMaximized: () => appWindow.isMaximized(),
    isFocused: () => appWindow.isFocused(),
    isFullscreen: () => appWindow.isFullscreen(),
    onResized: (handler) => appWindow.onResized(() => handler()),
    onFocusChanged: (handler) => appWindow.onFocusChanged(({ payload }) => handler(payload)),
  };
}
