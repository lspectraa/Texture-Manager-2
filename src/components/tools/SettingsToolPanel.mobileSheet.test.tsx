/**
 * @vitest-environment jsdom
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_APP_SETTINGS_VIEW } from "../../domain/settings";
import { useMobileShellHistory } from "../../hooks/useMobileShellHistory";
import { initAppI18n } from "../../i18n";
import { resetMobileHistoryForTests } from "../../utils/mobileHistory";
import { SettingsToolPanel } from "./SettingsToolPanel";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

let root: Root | null = null;
let container: HTMLDivElement | null = null;

function historyToken(): string | null {
  const state = window.history.state as { tm?: string } | null;
  return state?.tm ?? null;
}

async function flushHistory(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
  await new Promise((resolve) => setTimeout(resolve, 0));
}

async function rewindHistory(): Promise<void> {
  resetMobileHistoryForTests();
  for (let step = 0; step < 40; step += 1) {
    const marker = { rewind: step };
    window.history.replaceState(marker, "");
    window.history.back();
    await flushHistory();
    const state = window.history.state as { rewind?: number } | null;
    if (state?.rewind === step) {
      window.history.replaceState(null, "", "/?shell=mobile");
      resetMobileHistoryForTests();
      return;
    }
  }
  throw new Error("history did not rewind");
}

async function goBack(): Promise<void> {
  await act(async () => {
    window.history.back();
    await flushHistory();
  });
}

function Harness(): ReactElement {
  const nav = useMobileShellHistory(true);
  const noop = () => undefined;
  return (
    <div>
      <button type="button" onClick={() => nav.navigate("settings")}>
        Open tool
      </button>
      <div data-tool={nav.selectedTool} />
      {nav.selectedTool === "settings" ? (
        <SettingsToolPanel
          settings={DEFAULT_APP_SETTINGS_VIEW}
          busy={false}
          error={null}
          appVersion="0.5.0"
          updateStatusMessage={null}
          updateStatusTone={null}
          updateCheckBusy={false}
          operationRunning={false}
          onThemeChange={noop}
          onLanguageChange={noop}
          onConcurrencyChange={noop}
          onBackupBeforePackChangesChange={noop}
          onPackBackupModeChange={noop}
          onAppBackgroundChange={noop}
          onAppBackgroundOpacityChange={noop}
          onAddCustomAppBackground={noop}
          onRemoveCustomAppBackground={noop}
          onGeometryDashPathSelected={noop}
          onClearGeometryDashOverride={noop}
          onRedetectGeometryDash={noop}
          onOpenCacheFolder={noop}
          onRegenerateSpriteIndex={noop}
          onResetDefaults={noop}
          onCheckForUpdates={noop}
          pickFolder={async () => undefined}
        />
      ) : null}
    </div>
  );
}

beforeEach(async () => {
  await rewindHistory();
  document.body.replaceChildren();
});

afterEach(async () => {
  await act(async () => {
    root?.unmount();
  });
  root = null;
  container?.remove();
  container = null;
  document.body.replaceChildren();
});

describe("Settings mobile language sheet", () => {
  it("closes on Back and leaves Settings mounted", async () => {
    await initAppI18n("en");
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root?.render((<Harness />) as ReactElement);
    });
    const openTool = [...document.querySelectorAll("button")].find((button) =>
      button.textContent?.includes("Open tool"),
    );
    await act(async () => {
      (openTool as HTMLButtonElement).click();
    });
    const language = [...document.querySelectorAll("button")].find((button) =>
      button.classList.contains("tm-m-sheet-btn"),
    );
    if (!(language instanceof HTMLButtonElement)) {
      throw new Error("missing language button");
    }
    await act(async () => {
      language.click();
    });
    expect(historyToken()).toBe("sheet");
    expect(document.querySelector(".tm-m-sheet-root")?.getAttribute("aria-hidden")).toBe("false");

    await goBack();
    expect(document.querySelector("[data-tool]")?.getAttribute("data-tool")).toBe("settings");
    expect(document.querySelector(".tm-m-sheet-root")?.getAttribute("aria-hidden")).toBe("true");
    expect(historyToken()).toBe("tool");

    await goBack();
    expect(document.querySelector("[data-tool]")?.getAttribute("data-tool")).toBe("home");
    expect(historyToken()).toBeNull();
  });
});
