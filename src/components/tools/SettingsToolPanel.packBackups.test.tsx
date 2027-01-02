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
      onPackBackupModeChange={(tool, mode) => {
        void saveAppSettings({ packBackupModes: { [tool]: mode } }).then(setSettings);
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
    node.textContent?.includes("Back up before a tool changes a pack"),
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

/** The three choices of one tool, each with whether it is the one that is on. */
function choices(tool: string): [string | null, boolean][] {
  return [...document.querySelectorAll(`[role="radiogroup"][aria-label="${tool}"] button`)].map(
    (node) => [node.textContent, node.getAttribute("aria-checked") === "true"],
  );
}

async function choose(tool: string, choice: string): Promise<void> {
  const found = [
    ...document.querySelectorAll<HTMLButtonElement>(
      `[role="radiogroup"][aria-label="${tool}"] button`,
    ),
  ].find((node) => node.textContent === choice);
  if (!found) {
    throw new Error(`missing choice: ${tool} ${choice}`);
  }
  await act(async () => {
    found.click();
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

  it("lets each tool leave the setting and follow it again", async () => {
    const [convert, port] = ["Back up before Convert", "Back up before Port"];
    const follows = (label: string) => [
      [label, true],
      ["On", false],
      ["Off", false],
    ];
    expect(choices(convert)).toEqual(follows("Default (on)"));
    expect(choices(port)).toEqual(follows("Default (on)"));

    await choose(convert, "Off");
    expect((await getAppSettings()).packBackupModes).toEqual({
      ...DEFAULT_APP_SETTINGS_VIEW.packBackupModes,
      convertToNewVersion: "off",
    });

    // The setting changes: the tool that follows it says so, the other keeps its choice.
    await toggle();
    expect(choices(convert)[2]).toEqual(["Off", true]);
    expect(choices(port)).toEqual(follows("Default (off)"));
    await choose(port, "On");
    expect((await getAppSettings()).packBackupModes).toEqual({
      ...DEFAULT_APP_SETTINGS_VIEW.packBackupModes,
      convertToNewVersion: "off",
      porterSplitter: "on",
    });

    await choose(convert, "Default (off)");
    await choose(port, "Default (off)");
    expect((await getAppSettings()).packBackupModes).toEqual(
      DEFAULT_APP_SETTINGS_VIEW.packBackupModes,
    );
    await toggle();
    expect(choices(convert)).toEqual(follows("Default (on)"));
  });
});
