import React from "react";
// Path redesign type (SPEC §4.1), bundled locally — the Tauri CSP blocks font CDNs.
import "@fontsource-variable/figtree/wght.css";
import "@fontsource-variable/figtree/wght-italic.css";
import "@fontsource-variable/outfit/wght.css";
import "@fontsource/ibm-plex-mono/500.css";
import "@fontsource/ibm-plex-mono/600.css";
import "@fontsource-variable/cinzel/wght.css";
import "./styles/tokens.css";
import ReactDOM from "react-dom/client";
import App from "./App";
import { NativeTitleTooltipHost } from "./components/NativeTitleTooltipHost";
import { mountTitleBar } from "./components/titlebar/mountTitleBar";
import {
  DEFAULT_APP_SETTINGS_VIEW,
  requiredOnboardingVersion,
} from "./domain/settings";
import { initAppI18n } from "./i18n";
import { resolveInitialAppLanguage } from "./i18n/languages";
import { getAppSettings } from "./services/tauriSettings";
import { applyShellDataset, isMobileShell } from "./utils/platform";
import { applyTheme, initTheme, setStoredTheme } from "./utils/theme";

const BOOTSTRAP_TIMEOUT_MS = 8000;

async function withTimeout<T>(
  promise: Promise<T>,
  fallback: T,
  timeoutMs = BOOTSTRAP_TIMEOUT_MS,
): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((resolve) => {
      window.setTimeout(() => resolve(fallback), timeoutMs);
    }),
  ]);
}

function mountNativeTitleTooltips(): void {
  if (document.getElementById("tm-title-tooltip-root")) {
    return;
  }
  const host = document.createElement("div");
  host.id = "tm-title-tooltip-root";
  document.body.appendChild(host);
  ReactDOM.createRoot(host).render(
    <React.StrictMode>
      <NativeTitleTooltipHost />
    </React.StrictMode>,
  );
}

function showBootError(error: unknown): void {
  const message = error instanceof Error ? error.message : String(error);
  console.error("[TM2] bootstrap failed", error);
  const root = document.getElementById("root");
  if (!root) {
    return;
  }
  root.innerHTML = `<p id="boot-fallback" style="white-space:pre-wrap;color:#ffb4b4">Failed to start Texture Manager 2:\n${message}</p>`;
}

async function bootstrap(): Promise<void> {
  applyShellDataset();
  // tm2-003: Windows/Linux windows have no native decorations, so the custom title bar mounts first
  // (own React root) and stays usable while the app boots and if it fails to start.
  try {
    mountTitleBar();
  } catch (error) {
    console.error("[TM2] title bar failed to mount", error);
  }
  mountNativeTitleTooltips();
  // First paint from localStorage; persisted settings refine it before render.
  initTheme();

  // Desktop app: suppress the browser default context menu everywhere.
  document.addEventListener("contextmenu", (event) => {
    event.preventDefault();
  });

  // `App` uses the same answer, and reports the error if there is one.
  const settingsRequest = getAppSettings();
  const settings = await withTimeout(
    settingsRequest.catch(() => ({
      ...DEFAULT_APP_SETTINGS_VIEW,
    })),
    { ...DEFAULT_APP_SETTINGS_VIEW },
  );
  applyTheme(settings.theme);
  setStoredTheme(settings.theme);

  const language = resolveInitialAppLanguage({
    persistedLanguage: settings.language,
    onboardingComplete:
      settings.onboardingVersion >= requiredOnboardingVersion(isMobileShell()),
  });
  await withTimeout(initAppI18n(language), undefined);

  ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
    <React.StrictMode>
      <App initialSettings={settingsRequest} />
    </React.StrictMode>,
  );
}

void bootstrap().catch(showBootError);
