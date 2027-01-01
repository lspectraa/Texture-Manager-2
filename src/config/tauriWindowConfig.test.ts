/// <reference types="node" />
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * tm2-003 custom title bar: the per-OS Tauri configs replace `app.windows` wholesale (JSON Merge Patch
 * replaces arrays), so each one repeats the base window. These tests keep them in step with the base
 * and keep Android on the unchanged base config.
 */
const repoRoot = path.resolve(__dirname, "../..");

type WindowConfig = Record<string, unknown>;
type TauriConfig = { app?: { windows?: WindowConfig[] } & Record<string, unknown> } & Record<string, unknown>;
type Capability = { identifier: string; platforms?: string[]; permissions: unknown[] };

function readJson<T>(relativePath: string): T {
  return JSON.parse(fs.readFileSync(path.join(repoRoot, relativePath), "utf8")) as T;
}

const TITLEBAR_WINDOW_KEYS: Record<"windows" | "linux" | "macos", WindowConfig> = {
  windows: { decorations: false },
  linux: { decorations: false },
  macos: { titleBarStyle: "Overlay", hiddenTitle: true, trafficLightPosition: { x: 16, y: 20 } },
};

const WINDOW_CONTROL_PERMISSIONS = [
  "core:window:allow-minimize",
  "core:window:allow-toggle-maximize",
  "core:window:allow-close",
  // Closes the window after Menu Maker asked about unsaved changes.
  "core:window:allow-destroy",
  "core:window:allow-start-dragging",
];

const base = readJson<TauriConfig>("src-tauri/tauri.conf.json");
const baseWindow = base.app?.windows?.[0] ?? {};

describe("Tauri window config for the custom title bar", () => {
  it("keeps the base window native, so Android (and iOS) keep their current window", () => {
    expect(base.app?.windows).toHaveLength(1);
    for (const key of ["decorations", "titleBarStyle", "hiddenTitle", "trafficLightPosition"]) {
      expect(baseWindow, key).not.toHaveProperty(key);
    }
    expect(readJson<TauriConfig>("src-tauri/tauri.android.conf.json")).not.toHaveProperty("app");
  });

  it.each(Object.entries(TITLEBAR_WINDOW_KEYS))(
    "tauri.%s.conf.json is the base window plus only its title bar keys",
    (os, keys) => {
      const config = readJson<TauriConfig>(`src-tauri/tauri.${os}.conf.json`);
      expect(Object.keys(config.app ?? {})).toEqual(["windows"]);
      expect(config.app?.windows).toEqual([{ ...baseWindow, ...keys }]);
    },
  );

  it("only Linux also overrides the bundle: no upscaler sidecars (they ship for Windows/macOS only)", () => {
    expect(Object.keys(readJson<TauriConfig>("src-tauri/tauri.windows.conf.json"))).toEqual(["app"]);
    expect(Object.keys(readJson<TauriConfig>("src-tauri/tauri.macos.conf.json"))).toEqual(["app"]);
    const linux = readJson<TauriConfig>("src-tauri/tauri.linux.conf.json");
    expect(Object.keys(linux)).toEqual(["app", "bundle"]);
    expect(linux.bundle).toEqual({ externalBin: [] });
    const baseBundle = base.bundle as { externalBin?: string[] } | undefined;
    expect(baseBundle?.externalBin?.length).toBeGreaterThan(0);
  });

  it("does not touch the updater config", () => {
    const updater = (base.plugins as { updater?: Record<string, unknown> } | undefined)?.updater;
    expect(typeof updater?.pubkey).toBe("string");
    for (const os of Object.keys(TITLEBAR_WINDOW_KEYS)) {
      expect(readJson<TauriConfig>(`src-tauri/tauri.${os}.conf.json`)).not.toHaveProperty("plugins");
    }
  });
});

describe("window permissions for the custom title bar", () => {
  it("grants the control and drag permissions on desktop only", () => {
    const desktop = readJson<Capability>("src-tauri/capabilities/desktop.json");
    expect(desktop.platforms).toEqual(["macOS", "windows", "linux"]);
    expect(desktop.permissions).toEqual(expect.arrayContaining(WINDOW_CONTROL_PERMISSIONS));
  });

  it("leaves the Android and shared capabilities unchanged", () => {
    for (const file of ["mobile.json", "default.json"]) {
      const capability = readJson<Capability>(`src-tauri/capabilities/${file}`);
      for (const permission of WINDOW_CONTROL_PERMISSIONS) {
        expect(capability.permissions, `${file} ${permission}`).not.toContain(permission);
      }
    }
  });
});
