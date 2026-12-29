/**
 * @vitest-environment jsdom
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { act, useState, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_APP_SETTINGS_VIEW } from "../../domain/settings";
import { initAppI18n } from "../../i18n";
import { getAppSettings, saveAppSettings } from "../../services/tauriSettings";
import { SettingsToolPanel } from "./SettingsToolPanel";

let root: Root | null = null;
let container: HTMLDivElement | null = null;

function Harness(): ReactElement {
  const [settings, setSettings] = useState(DEFAULT_APP_SETTINGS_VIEW);
  const noop = () => undefined;
  return (
    <SettingsToolPanel
      settings={settings}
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
      onBackupBeforePackChangesChange={(value) => {
        void saveAppSettings({ backupBeforePackChanges: value }).then(setSettings);
      }}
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
  );
}

function backupToggle(): HTMLInputElement {
  const label = [...document.querySelectorAll("label")].find((node) =>
    node.textContent?.includes("Back up before Convert or Port"),
  );
  const input = label?.querySelector("input");
  if (!input) {
    throw new Error("missing backup toggle");
  }
  return input;
}

async function toggle(): Promise<void> {
  await act(async () => {
    backupToggle().click();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

beforeEach(async () => {
  await initAppI18n("en");
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root?.render(<Harness />);
  });
});

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  root = null;
  container?.remove();
  container = null;
});

describe("Settings: pack backups", () => {
  it("is on by default and saves the choice", async () => {
    expect(backupToggle().checked).toBe(true);

    await toggle();
    expect(backupToggle().checked).toBe(false);
    expect((await getAppSettings()).backupBeforePackChanges).toBe(false);
    // Saving another setting keeps it.
    expect((await saveAppSettings({ theme: "light" })).backupBeforePackChanges).toBe(false);

    await toggle();
    expect(backupToggle().checked).toBe(true);
    expect((await getAppSettings()).backupBeforePackChanges).toBe(true);
  });
});
