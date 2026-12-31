/**
 * @vitest-environment jsdom
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_APP_SETTINGS_VIEW } from "../domain/settings";
import { initAppI18n } from "../i18n";
import { SettingsToolPanel } from "./tools/SettingsToolPanel";
import { ThemeStylePicker } from "./ThemeStylePicker";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

let container: HTMLDivElement;
let root: Root;

beforeAll(async () => {
  await initAppI18n("en");
});

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
});

describe("theme choices", () => {
  it("offers system on the onboarding style picker", () => {
    act(() => {
      root.render(
        <ThemeStylePicker value="dark" onChange={() => undefined} variant="onboarding" />,
      );
    });
    const options = [...container.querySelectorAll<HTMLButtonElement>("[data-theme-option]")].map(
      (button) => button.dataset.themeOption,
    );
    expect(options).toEqual(["light", "dark", "system"]);
    expect(container.querySelector("[data-theme-option='system']")?.textContent).toContain("System");
  });

  it("offers system in settings", () => {
    const noop = () => undefined;
    act(() => {
      root.render(
        <SettingsToolPanel
          settings={DEFAULT_APP_SETTINGS_VIEW}
          busy={false}
          error={null}
          appVersion="0.0.0"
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
        />,
      );
    });
    const labels = [...container.querySelectorAll(".tm-settings-style-pills [role='radio']")].map(
      (button) => button.textContent,
    );
    expect(labels).toEqual(["Dark", "Light", "System"]);
  });
});
