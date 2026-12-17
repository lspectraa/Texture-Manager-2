/**
 * Custom title bar, locked design FINAL B2-b (tm2-003).
 *
 * Drag regions follow SPEC §6: `data-tauri-drag-region` sits on the bar and on every non-interactive
 * child (Tauri 2 applies a bare attribute to the element that carries it), never on the three control
 * buttons. Tauri's drag script also toggles maximize on a double-click of a drag region.
 */
import type { UnlistenFn } from "@tauri-apps/api/event";
import i18n from "i18next";
import { useEffect, useMemo, useReducer, useState, type ReactElement } from "react";
import {
  tauriWindowControls,
  type TitleBarWindowControls,
} from "../../services/tauriWindowControls";
import "../../styles/titlebar.css";
import {
  INITIAL_TITLEBAR_WINDOW_STATE,
  TITLEBAR_CONTROLS,
  applyTitleBarDataset,
  isTitleBarHidden,
  sameTitleBarWindowState,
  showsRestoredWindowFrame,
  titleBarControlGlyph,
  titleBarControlLabel,
  titleBarText,
  type TitleBarControl,
  type TitleBarGlyph,
  type TitleBarPlatform,
  type TitleBarText,
  type TitleBarWindowState,
} from "../../utils/titlebar";

/** Existing app icon assets (`public/`), also used by index.html. 32 px for 1x, 512 px for HiDPI. */
const APP_ICON_SRC = "/app-icon-32.png";
const APP_ICON_SRCSET = "/app-icon-32.png 32w, /app-icon.png 512w";

type TitleBarProps = {
  platform: TitleBarPlatform;
  /** Window API. Defaults to the current Tauri window; null (browser preview) makes the controls inert. */
  controls?: TitleBarWindowControls | null;
};

/** 12 × 12 line glyphs from the locked mockup (round3/_build/common.js `ICONS`). */
function TitleBarGlyphIcon({ glyph }: { glyph: TitleBarGlyph }): ReactElement {
  switch (glyph) {
    case "minimize":
      return (
        <svg viewBox="0 0 12 12" aria-hidden="true" focusable="false">
          <path d="M1.5 6.25h9" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
        </svg>
      );
    case "maximize":
      return (
        <svg viewBox="0 0 12 12" aria-hidden="true" focusable="false">
          <rect
            x="1.9"
            y="1.9"
            width="8.2"
            height="8.2"
            rx=".6"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.3"
          />
        </svg>
      );
    case "restore":
      return (
        <svg viewBox="0 0 12 12" aria-hidden="true" focusable="false">
          <path
            d="M4.2 3.4V1.9h5.9v5.9H8.6"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.2"
            strokeLinejoin="round"
          />
          <rect
            x="1.7"
            y="4.1"
            width="6.2"
            height="6.2"
            rx=".5"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.2"
          />
        </svg>
      );
    case "close":
      return (
        <svg viewBox="0 0 12 12" aria-hidden="true" focusable="false">
          <path
            d="M2.2 2.2l7.6 7.6M9.8 2.2l-7.6 7.6"
            stroke="currentColor"
            strokeWidth="1.3"
            strokeLinecap="round"
          />
        </svg>
      );
  }
}

/**
 * Bar text, translated once i18n is ready. The bar mounts before i18n initializes (it must be usable
 * during boot), so it starts with the English catalog and re-renders on `initialized` / `languageChanged`.
 */
function useTitleBarText(): TitleBarText {
  const [, rerender] = useReducer((count: number) => count + 1, 0);
  useEffect(() => {
    const update = () => rerender();
    i18n.on("initialized", update);
    i18n.on("languageChanged", update);
    if (i18n.isInitialized) {
      // i18n may have finished between the first render and this subscription.
      update();
    }
    return () => {
      i18n.off("initialized", update);
      i18n.off("languageChanged", update);
    };
  }, []);
  return titleBarText(i18n.isInitialized ? (key) => i18n.t(key) : null);
}

/** Maximized / focused / full-screen state from `isMaximized()` + `onResized` and `onFocusChanged` (SPEC §6). */
function useTitleBarWindowState(
  platform: TitleBarPlatform,
  controls: TitleBarWindowControls | null,
): TitleBarWindowState {
  const [state, setState] = useState<TitleBarWindowState>(INITIAL_TITLEBAR_WINDOW_STATE);

  useEffect(() => {
    if (!controls) {
      return undefined;
    }
    let disposed = false;
    let focusEventSeen = false;
    let refreshing = false;
    let refreshQueued = false;
    const unlisteners: UnlistenFn[] = [];

    const merge = (patch: Partial<TitleBarWindowState>) => {
      if (disposed) {
        return;
      }
      setState((previous) => {
        const next = { ...previous, ...patch };
        return sameTitleBarWindowState(previous, next) ? previous : next;
      });
    };

    // Resize events arrive in bursts while dragging an edge; keep one query in flight and re-run once.
    const refreshFrameState = async () => {
      if (refreshing) {
        refreshQueued = true;
        return;
      }
      refreshing = true;
      try {
        do {
          refreshQueued = false;
          const [maximized, fullscreen] = await Promise.all([
            controls.isMaximized(),
            platform === "macos" ? controls.isFullscreen() : Promise.resolve(false),
          ]);
          merge({ maximized, fullscreen });
        } while (refreshQueued && !disposed);
      } catch (error) {
        console.warn("[TM2] title bar could not read the window state", error);
      } finally {
        refreshing = false;
      }
    };

    const keep = (subscription: Promise<UnlistenFn>) => {
      subscription.then(
        (unlisten) => {
          if (disposed) {
            unlisten();
          } else {
            unlisteners.push(unlisten);
          }
        },
        (error: unknown) => console.warn("[TM2] title bar could not listen to the window", error),
      );
    };

    keep(controls.onResized(() => void refreshFrameState()));
    keep(
      controls.onFocusChanged((focused) => {
        focusEventSeen = true;
        merge({ focused });
      }),
    );
    void refreshFrameState();
    controls.isFocused().then(
      (focused) => {
        if (!focusEventSeen) {
          merge({ focused });
        }
      },
      () => undefined,
    );

    return () => {
      disposed = true;
      unlisteners.splice(0).forEach((unlisten) => unlisten());
    };
  }, [platform, controls]);

  return state;
}

export function TitleBar({ platform, controls }: TitleBarProps): ReactElement | null {
  const windowControls = useMemo(
    () => (controls === undefined ? tauriWindowControls() : controls),
    [controls],
  );
  const text = useTitleBarText();
  const state = useTitleBarWindowState(platform, windowControls);
  const hidden = isTitleBarHidden(platform, state);

  useEffect(() => {
    applyTitleBarDataset(platform, hidden);
  }, [platform, hidden]);

  if (hidden) {
    return null;
  }

  const runControl = (control: TitleBarControl) => {
    if (!windowControls) {
      return;
    }
    const action =
      control === "minimize"
        ? windowControls.minimize
        : control === "maximize"
          ? windowControls.toggleMaximize
          : windowControls.close;
    action().catch((error: unknown) => {
      console.warn(`[TM2] title bar ${control} failed`, error);
    });
  };

  const className = [
    "tm-titlebar",
    `tm-titlebar--${platform}`,
    state.focused ? "" : "is-inactive",
    state.maximized ? "is-maximized" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <>
      <div className={className} data-tauri-drag-region>
        <div className="tm-titlebar-lead" data-tauri-drag-region>
          <div className="tm-titlebar-tab" data-tauri-drag-region aria-hidden="true" />
          <img
            className="tm-titlebar-icon"
            data-tauri-drag-region
            src={APP_ICON_SRC}
            srcSet={APP_ICON_SRCSET}
            sizes="20px"
            width={20}
            height={20}
            alt=""
            draggable={false}
          />
          <span className="tm-titlebar-label" data-tauri-drag-region>
            {text.productName}
          </span>
          <div className="tm-titlebar-streak" data-tauri-drag-region aria-hidden="true">
            <span className="tm-titlebar-streak-a" data-tauri-drag-region />
            <span className="tm-titlebar-streak-b" data-tauri-drag-region />
            <span className="tm-titlebar-streak-c" data-tauri-drag-region />
          </div>
        </div>
        <div className="tm-titlebar-hatch" data-tauri-drag-region aria-hidden="true" />
        <div className="tm-titlebar-plate" data-tauri-drag-region aria-hidden="true" />
        <div className="tm-titlebar-plate-edge" data-tauri-drag-region aria-hidden="true" />
        {platform === "macos" ? null : (
          <div className="tm-titlebar-controls" data-tauri-drag-region>
            {TITLEBAR_CONTROLS.map((control) => {
              const label = titleBarControlLabel(control, state.maximized, text);
              return (
                <button
                  key={control}
                  type="button"
                  className={`tm-titlebar-btn tm-titlebar-btn--${control}`}
                  aria-label={label}
                  title={label}
                  onClick={() => runControl(control)}
                >
                  <span className="tm-titlebar-btn-box" aria-hidden="true" />
                  <TitleBarGlyphIcon glyph={titleBarControlGlyph(control, state.maximized)} />
                </button>
              );
            })}
          </div>
        )}
      </div>
      {showsRestoredWindowFrame(platform, state) ? (
        <div className="tm-window-frame" aria-hidden="true" />
      ) : null}
    </>
  );
}
