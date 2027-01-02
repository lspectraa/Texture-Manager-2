import { useEffect, useRef } from "react";
import { tauriWindowControls } from "../services/tauriWindowControls";

/**
 * Calls `onReturn` when the user comes back to the window, for example from another app. The
 * native event is the reliable one; a webview does not always get the focus with its window. One
 * return can call it more than once.
 */
export function useWindowReturn(enabled: boolean, onReturn: () => void): void {
  const handler = useRef(onReturn);
  useEffect(() => {
    handler.current = onReturn;
  });

  useEffect(() => {
    if (!enabled) {
      return;
    }
    let unlisten: (() => void) | null = null;
    let disposed = false;
    const onShown = (): void => {
      if (document.visibilityState !== "hidden") {
        handler.current();
      }
    };
    window.addEventListener("focus", onShown);
    document.addEventListener("visibilitychange", onShown);
    tauriWindowControls()
      ?.onFocusChanged((focused) => {
        if (focused) {
          onShown();
        }
      })
      .then(
        (stop) => {
          if (disposed) {
            stop();
          } else {
            unlisten = stop;
          }
        },
        (err: unknown) => console.warn("[TM2] could not listen to the window focus", err),
      );
    return () => {
      disposed = true;
      unlisten?.();
      window.removeEventListener("focus", onShown);
      document.removeEventListener("visibilitychange", onShown);
    };
  }, [enabled]);
}
