/**
 * @vitest-environment jsdom
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { act, useState, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_PACK_INSTALLER_BRIDGE,
  type InstallPlan,
  type PackInstallerBridge,
} from "../../domain/packInstaller";
import { DEFAULT_APP_SETTINGS_VIEW } from "../../domain/settings";
import { initAppI18n } from "../../i18n";
import {
  cleanupPackInstallTemp,
  discoverPackInstall,
  getPackPngDataUrl,
  installPackPlan,
} from "../../services/tauriPackInstaller";
import { pickUserFile } from "../../services/tauriPicker";
import { TexturePackInstallerToolPanel } from "./TexturePackInstallerToolPanel";

vi.mock("@tauri-apps/api/webview", () => ({
  getCurrentWebview: () => ({
    onDragDropEvent: async () => () => undefined,
  }),
}));

vi.mock("../../services/tauriOperations", () => ({
  isTauriRuntime: () => true,
}));

vi.mock("../../services/tauriPicker", () => ({
  pickUserFile: vi.fn(),
  pickUserFolder: vi.fn(),
}));

vi.mock("../../services/tauriPackInstaller", () => ({
  cleanupPackInstallTemp: vi.fn(async () => undefined),
  createTexturePack: vi.fn(),
  deleteInstalledPack: vi.fn(),
  discoverPackInstall: vi.fn(),
  getPackPngDataUrl: vi.fn(async () => null),
  getPackPngDataUrlFromDir: vi.fn(async () => null),
  installPackPlan: vi.fn(),
  listInstalledPacks: vi.fn(async () => []),
  readPackMetadata: vi.fn(),
  readTextureLoaderApplied: vi.fn(),
  runPackOperation: vi.fn(),
  updateInstalledPackMetadata: vi.fn(),
  writeTextureLoaderApplied: vi.fn(),
}));

const zipPlan: InstallPlan = {
  sourcePath: "/downloads/pack.zip",
  workRoot: "/t/extract-1/Demo",
  isZip: true,
  tempDir: "/t/extract-1",
  units: [
    {
      id: "pack:Demo",
      kind: "pack",
      label: "Demo",
      sourcePath: "/t/extract-1/Demo",
      destinationPath: "/gd/packs/Demo",
      enabled: true,
      metadata: {
        textureldr: "1.5.0",
        name: "Demo",
        id: "tester.demo",
        version: "1.0.0",
        author: "tester",
      },
      packPngPath: "/t/extract-1/Demo/pack.png",
    },
  ],
};

let root: Root | null = null;
let container: HTMLDivElement | null = null;

function Harness(): ReactElement {
  const [bridge, setBridge] = useState<PackInstallerBridge>(DEFAULT_PACK_INSTALLER_BRIDGE);
  return (
    <TexturePackInstallerToolPanel
      geometryDashFound
      bridge={bridge}
      onBridgeChange={setBridge}
      onSendToTool={() => undefined}
      packBackupSettings={DEFAULT_APP_SETTINGS_VIEW}
    />
  );
}

async function flush(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

function installButton(): HTMLButtonElement {
  const button = container?.querySelector("button.tm-tool-run-btn");
  if (!(button instanceof HTMLButtonElement)) {
    throw new Error("missing install button");
  }
  return button;
}

async function discoverZip(): Promise<void> {
  vi.mocked(pickUserFile).mockResolvedValue("/downloads/pack.zip");
  vi.mocked(discoverPackInstall).mockResolvedValue(zipPlan);
  const browse = [...(container?.querySelectorAll("button") ?? [])].find((button) =>
    button.textContent?.includes("Browse zip"),
  );
  if (!(browse instanceof HTMLButtonElement)) {
    throw new Error("missing browse zip");
  }
  await act(async () => {
    browse.click();
  });
  await flush();
}

beforeEach(async () => {
  await initAppI18n("en");
  vi.mocked(cleanupPackInstallTemp).mockClear();
  vi.mocked(getPackPngDataUrl).mockClear();
  vi.mocked(installPackPlan).mockReset();
  vi.mocked(discoverPackInstall).mockReset();
  vi.mocked(pickUserFile).mockReset();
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
  container?.remove();
  root = null;
  container = null;
});

describe("TexturePackInstallerToolPanel zip install retry", () => {
  it("keeps the plan installed from a zip and sends that plan again", async () => {
    vi.mocked(installPackPlan).mockResolvedValue({
      installed: 1,
      skipped: 0,
      issues: [],
      consumedUnitIds: ["pack:Demo"],
    });
    await discoverZip();

    const button = installButton();
    expect(button.disabled).toBe(false);
    await act(async () => {
      button.click();
    });
    await flush();

    expect(container?.textContent).toContain("downloads/pack.zip");
    expect(installButton().disabled).toBe(false);
    expect(vi.mocked(cleanupPackInstallTemp)).not.toHaveBeenCalled();
    expect(vi.mocked(getPackPngDataUrl)).toHaveBeenCalledWith("/gd/packs/Demo/pack.png");

    await act(async () => {
      installButton().click();
    });
    await flush();

    expect(vi.mocked(installPackPlan)).toHaveBeenCalledTimes(2);
    const secondPlan = vi.mocked(installPackPlan).mock.calls[1]?.[0];
    expect(secondPlan?.isZip).toBe(true);
    expect(secondPlan?.tempDir).toBe("/t/extract-1");
    expect(secondPlan?.units[0]?.sourcePath).toBe("/t/extract-1/Demo");
    expect(secondPlan?.units[0]?.packPngPath).toBe("/gd/packs/Demo/pack.png");
  });

  it("tells the user to select the archive again when the extract is gone", async () => {
    vi.mocked(installPackPlan).mockResolvedValue({
      installed: 0,
      skipped: 1,
      consumedUnitIds: [],
      issues: [
        {
          level: "error",
          code: "packInstallReselectArchive",
          message: "Failed to install `Demo`: invalid path: source must be a directory",
        },
      ],
    });
    await discoverZip();
    await act(async () => {
      installButton().click();
    });
    await flush();

    const text = container?.textContent ?? "";
    expect(text).toContain(
      "The extracted files were already moved. Select the archive again to retry this install.",
    );
    expect(text).not.toContain("source must be a directory");
    expect(container?.textContent).toContain("downloads/pack.zip");
    expect(installButton().disabled).toBe(false);
  });
});
