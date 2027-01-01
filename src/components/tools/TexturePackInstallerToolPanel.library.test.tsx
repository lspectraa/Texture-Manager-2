/**
 * @vitest-environment jsdom
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { act, useState, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_PACK_INSTALLER_BRIDGE,
  type InstalledPack,
  type PackInstallerBridge,
} from "../../domain/packInstaller";
import type { PackSpriteRef, PackSprites } from "../../domain/packSprites";
import {
  DEFAULT_APP_SETTINGS_VIEW,
  type PackBackupModes,
  type SaveAppSettingsRequest,
} from "../../domain/settings";
import { initAppI18n } from "../../i18n";
import {
  TexturePackInstallerToolPanel,
  type PackInstallerSidebarActions,
} from "./TexturePackInstallerToolPanel";

type InvokeArgs = Record<string, unknown>;

/** Backend commands of the current test. A command that is not listed resolves to `null`. */
const backend = vi.hoisted(() => ({
  commands: {} as Record<string, (args: Record<string, unknown>) => unknown>,
  calls: [] as { command: string; args: Record<string, unknown> }[],
}));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: async (command: string, args: InvokeArgs = {}) => {
    backend.calls.push({ command, args });
    return backend.commands[command]?.(args) ?? null;
  },
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: async () => () => undefined,
}));

/** What the save dialog returns. `null` is Cancel. */
const saveDialog = vi.hoisted(() => ({ answer: null as string | null, options: [] as unknown[] }));

vi.mock("@tauri-apps/plugin-dialog", () => ({
  open: async () => null,
  save: async (options: unknown) => {
    saveDialog.options.push(options);
    return saveDialog.answer;
  },
}));

vi.mock("@tauri-apps/api/webview", () => ({
  getCurrentWebview: () => ({
    onDragDropEvent: async () => () => undefined,
  }),
}));

vi.mock("../../utils/platform", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../utils/platform")>()),
  isTauriRuntime: () => true,
}));

class ResizeObserverStub {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

const demoPack: InstalledPack = {
  id: "tester.demo",
  folderName: "Demo",
  path: "/gd/packs/Demo",
  metadata: {
    textureldr: "1.5.0",
    name: "Demo Pack",
    id: "tester.demo",
    version: "1.0.0",
    author: "tester",
  },
};

/** What the panel offers the metadata sidebar, which is not rendered here. */
const sidebar: { actions: PackInstallerSidebarActions | null } = { actions: null };
const keepSidebarActions = (actions: PackInstallerSidebarActions): void => {
  sidebar.actions = actions;
};

let root: Root | null = null;
let container: HTMLDivElement | null = null;

function Harness(): ReactElement {
  const [bridge, setBridge] = useState<PackInstallerBridge>({
    ...DEFAULT_PACK_INSTALLER_BRIDGE,
    mode: "library",
  });
  const [settings, setSettings] = useState(DEFAULT_APP_SETTINGS_VIEW);
  return (
    <TexturePackInstallerToolPanel
      geometryDashFound
      bridge={bridge}
      onBridgeChange={setBridge}
      onSidebarActionsChange={keepSidebarActions}
      packBackupSettings={settings}
      onAppSettingsUpdated={setSettings}
    />
  );
}

async function flush(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

function callsTo(command: string): InvokeArgs[] {
  return backend.calls.filter((call) => call.command === command).map((call) => call.args);
}

function buttons(label: string): HTMLButtonElement[] {
  return [...document.querySelectorAll("button")].filter((button) =>
    button.textContent?.includes(label),
  );
}

async function click(label: string): Promise<void> {
  const button = buttons(label).pop();
  if (!button) {
    throw new Error(`missing button: ${label}`);
  }
  await act(async () => {
    button.click();
  });
  await flush();
}

async function type(input: HTMLInputElement, value: string): Promise<void> {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await flush();
}

async function renderLibrary(): Promise<void> {
  await act(async () => {
    root?.render(<Harness />);
  });
  await flush();
}

function statusText(): string | null {
  return document.querySelector(".tm-pack-status")?.textContent ?? null;
}

/** Select the pack card, which shows the row of pack actions. */
async function selectPack(title = "Demo Pack"): Promise<void> {
  const card = [...document.querySelectorAll<HTMLElement>(".tm-pack-library-card-main")].find(
    (node) => node.textContent?.includes(title),
  );
  if (!card) {
    throw new Error(`missing pack: ${title}`);
  }
  await act(async () => {
    card.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  });
  await flush();
}

beforeEach(async () => {
  await initAppI18n("en");
  vi.stubGlobal("ResizeObserver", ResizeObserverStub);
  backend.calls = [];
  saveDialog.answer = null;
  saveDialog.options = [];
  backend.commands = {
    list_installed_packs: () => [demoPack],
    read_pack_metadata: () => ({ metadata: demoPack.metadata, packPngPath: null }),
    read_texture_loader_applied: () => ({
      savedJsonPath: "/gd/saved.json",
      modSaveDir: "/gd",
      supported: true,
      entries: [],
    }),
  };
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  root = null;
  container?.remove();
  container = null;
  vi.unstubAllGlobals();
});

describe("Browse sprites", () => {
  const sprites: PackSprites = {
    sheets: [
      {
        path: "GJ_GameSheet03-uhd.plist",
        name: "GJ_GameSheet03-uhd",
        folder: "",
        spriteNames: ["GJ_playBtn_001.png", "edit_eBtn_001.png"],
      },
    ],
    images: ["GJ_gradientBG-uhd.png"],
    unreadable: ["broken.plist"],
  };

  function tileNames(): (string | null)[] {
    return [...document.querySelectorAll(".tm-pack-sprite-name")].map((node) => node.textContent);
  }

  beforeEach(() => {
    backend.commands.browse_pack_sprites = () => sprites;
    backend.commands.pack_sprite_thumbs = ({ sprites: asked }) =>
      (asked as PackSpriteRef[]).map(({ name }) =>
        name === "edit_eBtn_001.png" ? null : `data:image/png;base64,${name}`,
      );
  });

  it("shows the pack's sprites and loads the thumbs on screen once", async () => {
    await renderLibrary();
    await selectPack();
    await click("Browse sprites");

    expect(callsTo("browse_pack_sprites")).toEqual([{ packDir: demoPack.path }]);
    expect(tileNames()).toEqual([
      "GJ_playBtn_001.png",
      "edit_eBtn_001.png",
      "GJ_gradientBG-uhd.png",
    ]);
    expect(document.querySelectorAll("img.tm-menu-recolor-thumb")).toHaveLength(2);
    expect(document.body.textContent).toContain("Sheets that could not be read: 1");

    await flush();
    // The sprite without a thumb is not asked for again.
    expect(callsTo("pack_sprite_thumbs")).toHaveLength(1);
  });

  it("searches by sprite name and says when nothing matches", async () => {
    await renderLibrary();
    await selectPack();
    await click("Browse sprites");
    const search = document.querySelector<HTMLInputElement>('input[placeholder="Sprite name"]')!;

    await type(search, "playbtn");
    expect(tileNames()).toEqual(["GJ_playBtn_001.png"]);
    expect(document.body.textContent).toContain("Sprites: 1 of 3");

    await type(search, "nothing like this");
    expect(tileNames()).toEqual([]);
    expect(document.body.textContent).toContain("No sprites match.");
  });

  it("returns to the library and frees the pack", async () => {
    await renderLibrary();
    await selectPack();
    await click("Browse sprites");
    expect(document.querySelector(".tm-pack-library-card")).toBeNull();

    await click("Back to library");
    expect(document.querySelector(".tm-pack-library-card")).not.toBeNull();
    expect(callsTo("close_pack_browser")).toHaveLength(1);
  });

  it("shows why a pack cannot be read", async () => {
    backend.commands.browse_pack_sprites = () => {
      throw "invalid path: pack folder is a link";
    };
    await renderLibrary();
    await selectPack();
    await click("Browse sprites");
    expect(document.querySelector('[role="alert"]')?.textContent).toBe("pack folder is a link");
  });
});

describe("Save one sprite", () => {
  const savedPath = "/home/user/sprites/GJ_playBtn_001-uhd.png";

  function tile(name: string): HTMLElement {
    const found = [...document.querySelectorAll<HTMLElement>(".tm-pack-sprite-tile")].find(
      (node) => node.querySelector(".tm-pack-sprite-name")?.textContent === name,
    );
    if (!found) {
      throw new Error(`missing sprite: ${name}`);
    }
    return found;
  }

  async function pressSave(name: string): Promise<void> {
    await act(async () => {
      tile(name).querySelector<HTMLButtonElement>(`button[aria-label="Save ${name} as PNG…"]`)!.click();
    });
    await flush();
  }

  async function openMenu(name: string): Promise<HTMLElement> {
    await act(async () => {
      tile(name).dispatchEvent(
        new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 40, clientY: 50 }),
      );
    });
    return document.querySelector<HTMLElement>('[role="menu"]')!;
  }

  function notice(): string {
    return document.querySelector(".tm-pack-sprites-notice")?.textContent ?? "";
  }

  beforeEach(async () => {
    backend.commands.browse_pack_sprites = (): PackSprites => ({
      sheets: [
        {
          path: "GJ_GameSheet03-uhd.plist",
          name: "GJ_GameSheet03-uhd",
          folder: "",
          spriteNames: ["GJ_playBtn_001.png"],
        },
      ],
      images: ["extras/logo-hd.png"],
      unreadable: [],
    });
    backend.commands.pack_sprite_thumbs = ({ sprites }) =>
      (sprites as PackSpriteRef[]).map(() => "data:image/png;base64,");
    backend.commands.save_pack_sprite = ({ outputPath }) => outputPath;
    await renderLibrary();
    await selectPack();
    await click("Browse sprites");
  });

  it("saves a frame of a sheet to the picked file and says so", async () => {
    saveDialog.answer = savedPath;
    await pressSave("GJ_playBtn_001.png");

    expect(saveDialog.options).toEqual([
      expect.objectContaining({
        defaultPath: "GJ_playBtn_001-uhd.png",
        filters: [{ name: "PNG image", extensions: ["png"] }],
      }),
    ]);
    expect(callsTo("save_pack_sprite")).toEqual([
      {
        packDir: demoPack.path,
        sprite: { sheet: "GJ_GameSheet03-uhd.plist", name: "GJ_playBtn_001.png" },
        outputPath: savedPath,
      },
    ]);
    expect(notice()).toBe("Saved GJ_playBtn_001-uhd.png");
  });

  it("saves an image without a sheet from the right-click menu", async () => {
    saveDialog.answer = "/home/user/sprites/logo-hd.png";
    const menu = await openMenu("logo-hd.png");
    const item = menu.querySelector<HTMLButtonElement>('[role="menuitem"]')!;
    expect(document.activeElement).toBe(item);
    await act(async () => item.click());
    await flush();

    expect(document.querySelector('[role="menu"]')).toBeNull();
    expect(saveDialog.options).toEqual([expect.objectContaining({ defaultPath: "logo-hd.png" })]);
    expect(callsTo("save_pack_sprite")).toEqual([
      expect.objectContaining({ sprite: { sheet: null, name: "extras/logo-hd.png" } }),
    ]);
  });

  it("closes the menu on Escape and puts the focus back", async () => {
    const button = tile("logo-hd.png").querySelector("button")!;
    button.focus();
    const menu = await openMenu("logo-hd.png");
    await act(async () => {
      menu
        .querySelector("button")!
        .dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(document.querySelector('[role="menu"]')).toBeNull();
    expect(document.activeElement).toBe(button);
    expect(saveDialog.options).toEqual([]);
  });

  it("does nothing when the save dialog is canceled", async () => {
    await pressSave("GJ_playBtn_001.png");
    expect(saveDialog.options).toHaveLength(1);
    expect(callsTo("save_pack_sprite")).toEqual([]);
    expect(notice()).toBe("");
  });

  it("says why a sprite was not saved, and can save again", async () => {
    saveDialog.answer = savedPath;
    backend.commands.save_pack_sprite = () => {
      throw "io error: No space left on device";
    };
    await pressSave("GJ_playBtn_001.png");
    expect(notice()).toBe("Could not save the sprite.No space left on device");

    backend.commands.save_pack_sprite = ({ outputPath }) => outputPath;
    await pressSave("GJ_playBtn_001.png");
    expect(notice()).toBe("Saved GJ_playBtn_001-uhd.png");
  });
});

describe("Search the library", () => {
  const pack = (folderName: string, name: string, author: string): InstalledPack => ({
    id: `library:${folderName}`,
    folderName,
    path: `/gd/packs/${folderName}`,
    metadata: { ...demoPack.metadata!, name, author, id: `tester.${folderName}` },
  });
  const aurora = pack("aurora", "Aurora", "Mira");
  const auroraCopy = pack("aurora-copy", "Aurora copy", "Mira");
  const zenith = pack("old-folder", "Zenith", "Tom");
  let packs: InstalledPack[];

  function shown(): (string | null)[] {
    return [...document.querySelectorAll(".tm-pack-library-title")].map((node) => node.textContent);
  }

  function searchField(): HTMLInputElement {
    return document.querySelector<HTMLInputElement>(".tm-pack-library-search input")!;
  }

  beforeEach(async () => {
    packs = [aurora, auroraCopy, zenith];
    backend.commands.list_installed_packs = () => packs;
    backend.commands.read_pack_metadata = () => null;
    await renderLibrary();
  });

  it("filters while typing by name, author or folder, and clears", async () => {
    expect(shown()).toEqual(["Aurora", "Aurora copy", "Zenith"]);
    await type(searchField(), "AURORA");
    expect(shown()).toEqual(["Aurora", "Aurora copy"]);
    await type(searchField(), "tom");
    expect(shown()).toEqual(["Zenith"]);
    await type(searchField(), "old-folder");
    expect(shown()).toEqual(["Zenith"]);

    await type(searchField(), "nebula");
    expect(shown()).toEqual([]);
    expect(document.querySelector(".tm-pack-library-empty")?.textContent).toBe(
      "No packs match “nebula”.",
    );

    await click("Clear");
    expect(shown()).toEqual(["Aurora", "Aurora copy", "Zenith"]);
    expect(document.activeElement).toBe(searchField());
    expect(buttons("Clear")).toHaveLength(0);
  });

  it("has no search field while the library is empty", async () => {
    packs = [];
    await click("Refresh");
    expect(searchField()).toBeNull();
    expect(document.body.textContent).toContain("No packs found");
  });

  it("acts on the pack that is shown, and never on one the search hides", async () => {
    await selectPack("Zenith");
    await type(searchField(), "copy");
    expect(buttons("Export zip…")).toHaveLength(0);

    await selectPack("Aurora copy");
    saveDialog.answer = "/home/user/copy.zip";
    backend.commands.export_installed_pack_zip = ({ zipPath }) => zipPath;
    await click("Export zip…");
    expect(callsTo("export_installed_pack_zip")).toEqual([
      { packDir: auroraCopy.path, zipPath: "/home/user/copy.zip" },
    ]);
    expect(shown()).toEqual(["Aurora copy"]);
  });

  it("keeps the selection while the search hides it", async () => {
    await selectPack("Zenith");
    await type(searchField(), "aurora");
    await type(searchField(), "");
    expect(document.querySelector(".tm-pack-library-card.selected")?.textContent).toContain("Zenith");
    expect(buttons("Export zip…")).toHaveLength(1);
  });

  it("keeps the search after browsing sprites", async () => {
    backend.commands.browse_pack_sprites = () => ({ sheets: [], images: [], unreadable: [] });
    await type(searchField(), "zen");
    await selectPack("Zenith");
    await click("Browse sprites");
    await click("Back to library");
    expect(searchField().value).toBe("zen");
    expect(shown()).toEqual(["Zenith"]);
  });

  it("shows a duplicate also when its name does not match", async () => {
    const other = pack("nebula", "Nebula", "Mira");
    backend.commands.duplicate_installed_pack = () => {
      packs = [aurora, auroraCopy, other, zenith];
      return other;
    };
    await type(searchField(), "zen");
    await selectPack("Zenith");
    await click("Duplicate…");
    await click("Duplicate");
    expect(searchField().value).toBe("");
    expect(document.querySelector(".tm-pack-library-card.selected")?.textContent).toContain("Nebula");
  });

  it("does not drop a pack from the list while its name is edited", async () => {
    await type(searchField(), "zenith");
    await selectPack("Zenith");
    act(() => sidebar.actions?.updateLibraryPackMetadata({ ...zenith.metadata!, name: "Neb" }));
    expect(shown()).toEqual(["Neb"]);

    backend.commands.update_installed_pack_metadata = ({ metadata }) => ({
      metadata,
      packPngPath: null,
    });
    await act(async () => sidebar.actions?.saveLibraryMetadata());
    await flush();
    expect(searchField().value).toBe("");
    expect(shown()).toEqual(["Aurora", "Aurora copy", "Neb"]);
    await type(searchField(), "neb");
    expect(shown()).toEqual(["Neb"]);
  });
});

describe("Export zip", () => {
  it("writes the zip to the picked file and says where", async () => {
    saveDialog.answer = "/home/user/exports/Demo.zip";
    backend.commands.export_installed_pack_zip = ({ zipPath }) => zipPath;
    await renderLibrary();
    await selectPack();
    await click("Export zip…");

    expect(saveDialog.options).toEqual([expect.objectContaining({ defaultPath: "Demo.zip" })]);
    expect(callsTo("export_installed_pack_zip")).toEqual([
      { packDir: demoPack.path, zipPath: "/home/user/exports/Demo.zip" },
    ]);
    expect(statusText()).toBe("Exported Demo Pack to Demo.zip");
  });

  it("does nothing when the save dialog is canceled", async () => {
    await renderLibrary();
    await selectPack();
    await click("Export zip…");

    expect(saveDialog.options).toHaveLength(1);
    expect(callsTo("export_installed_pack_zip")).toEqual([]);
    expect(statusText()).toBeNull();
    expect(document.querySelector(".tm-progress-overlay")).toBeNull();
  });

  it("shows the reason when the export fails", async () => {
    saveDialog.answer = "/home/user/exports/Demo.zip";
    backend.commands.export_installed_pack_zip = () => {
      throw "io error: No space left on device";
    };
    await renderLibrary();
    await selectPack();
    await click("Export zip…");
    expect(statusText()).toBe("No space left on device");
  });
});

describe("Duplicate", () => {
  const copy: InstalledPack = {
    ...demoPack,
    id: "library:Demo Pack copy 2",
    folderName: "Demo Pack copy 2",
    path: "/gd/packs/Demo Pack copy 2",
    metadata: { ...demoPack.metadata!, name: "Demo Pack copy 2", id: "tester.demo-copy-2" },
  };

  function nameInput(): HTMLInputElement {
    const input = document.querySelector<HTMLInputElement>('[role="dialog"] input');
    if (!input) {
      throw new Error("missing name field");
    }
    return input;
  }

  it("suggests a name, then lists and selects the copy", async () => {
    let packs = [demoPack];
    backend.commands.list_installed_packs = () => packs;
    backend.commands.duplicate_installed_pack = () => {
      packs = [demoPack, copy];
      return copy;
    };
    await renderLibrary();
    await selectPack();
    await click("Duplicate…");
    expect(nameInput().value).toBe("Demo Pack copy");
    expect(callsTo("duplicate_installed_pack")).toEqual([]);

    await click("Duplicate");
    expect(callsTo("duplicate_installed_pack")).toEqual([
      { packDir: demoPack.path, name: "Demo Pack copy" },
    ]);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.querySelector(".tm-pack-library-card.selected")?.textContent).toContain(
      "Demo Pack copy 2",
    );
    expect(statusText()).toBe("Created Demo Pack copy 2");
  });

  it("needs a usable name and does nothing on Cancel", async () => {
    await renderLibrary();
    await selectPack();
    await click("Duplicate…");
    await type(nameInput(), " // ");
    expect(buttons("Duplicate").pop()?.disabled).toBe(true);

    await click("Cancel");
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(callsTo("duplicate_installed_pack")).toEqual([]);
  });

  it("shows the reason when the copy fails", async () => {
    backend.commands.duplicate_installed_pack = () => {
      throw "io error: this pack contains a link";
    };
    await renderLibrary();
    await selectPack();
    await click("Duplicate…");
    await click("Duplicate");
    expect(statusText()).toBe("this pack contains a link");
  });
});

describe("Backup and restore", () => {
  const changedPack: InstalledPack = {
    ...demoPack,
    previousVersion: {
      createdMs: new Date(2026, 11, 29, 14, 5).getTime(),
      operation: "porterSplitter",
    },
  };

  it("offers Restore only for a pack that has a previous version", async () => {
    await renderLibrary();
    await selectPack();
    expect(buttons("Restore previous version…")).toHaveLength(0);
  });

  it("asks first, then restores and refreshes the pack", async () => {
    let packs = [changedPack];
    backend.commands.list_installed_packs = () => packs;
    backend.commands.restore_previous_pack_version = () => {
      packs = [demoPack];
    };
    await renderLibrary();
    await selectPack();
    await click("Restore previous version…");
    const dialog = document.querySelector('[role="dialog"]')?.textContent ?? "";
    expect(dialog).toContain("saved before Port on Dec 29, 2026");
    expect(callsTo("restore_previous_pack_version")).toEqual([]);

    await click("Restore");
    expect(callsTo("restore_previous_pack_version")).toEqual([{ packDir: demoPack.path }]);
    expect(statusText()).toBe("Restored Demo Pack");
    expect(buttons("Restore previous version…")).toHaveLength(0);
  });

  it("keeps the pack when the dialog is canceled", async () => {
    backend.commands.list_installed_packs = () => [changedPack];
    await renderLibrary();
    await selectPack();
    await click("Restore previous version…");
    await click("Cancel");
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(callsTo("restore_previous_pack_version")).toEqual([]);
  });

  it("says why Port stopped, and offers Restore when the pack changed before the error", async () => {
    let packs = [demoPack];
    backend.commands.list_installed_packs = () => packs;
    backend.commands.run_pack_operation = () => {
      packs = [changedPack];
      throw "io error: porter reported 1 error(s)";
    };
    await renderLibrary();
    await selectPack();
    await click("Port…");
    await click("Port pack");
    expect(statusText()).toBe("porter reported 1 error(s)");
    expect(buttons("Restore previous version…")).toHaveLength(1);
  });
});

describe("Backup choice of Convert and Port", () => {
  /** The settings file of the engine, which it reads again for every operation. */
  let stored: PackBackupModes;

  function chosen(tool: string): string | null | undefined {
    return document.querySelector(
      `[role="radiogroup"][aria-label="${tool}"] button[aria-checked="true"]`,
    )?.textContent;
  }

  beforeEach(() => {
    stored = DEFAULT_APP_SETTINGS_VIEW.packBackupModes;
    backend.commands.save_app_settings = ({ request }) => {
      stored = { ...stored, ...(request as SaveAppSettingsRequest).packBackupModes };
      return { ...DEFAULT_APP_SETTINGS_VIEW, packBackupModes: stored };
    };
    backend.commands.run_pack_operation = () => ({ message: "Done" });
  });

  it("is kept for the tool it was made in", async () => {
    await renderLibrary();
    await selectPack();
    await click("Port…");
    expect(chosen("Back up before Port")).toBe("Default (on)");
    await click("Off");
    expect(chosen("Back up before Port")).toBe("Off");
    expect(callsTo("save_app_settings")).toEqual([
      { request: { packBackupModes: { porterSplitter: "off" } } },
    ]);

    await click("Convert to latest…");
    expect(chosen("Back up before Convert")).toBe("Default (on)");
    await click("On");
    expect(stored).toEqual({ convertToNewVersion: "on", porterSplitter: "off" });

    await click("Port…");
    await click("Default (on)");
    expect(stored).toEqual({ convertToNewVersion: "on", porterSplitter: "default" });
  });

  it("is in the settings file before the pack is changed", async () => {
    const save = backend.commands.save_app_settings;
    let finishSave = (): void => undefined;
    const waiting = new Promise<void>((resolve) => {
      finishSave = resolve;
    });
    backend.commands.save_app_settings = async (args) => {
      await waiting;
      return save(args);
    };
    await renderLibrary();
    await selectPack();
    await click("Port…");
    await click("Off");
    await click("Port pack");
    expect(callsTo("run_pack_operation")).toEqual([]);

    finishSave();
    await flush();
    expect(stored.porterSplitter).toBe("off");
    expect(callsTo("run_pack_operation")).toHaveLength(1);
  });

  it("leaves the pack alone when the choice could not be saved", async () => {
    let failSave = (): void => undefined;
    backend.commands.save_app_settings = () =>
      new Promise((_resolve, reject) => {
        failSave = () => reject("io error: No space left on device");
      });
    await renderLibrary();
    await selectPack();
    await click("Port…");
    await click("On");
    await click("Port pack");
    failSave();
    await flush();
    expect(callsTo("run_pack_operation")).toEqual([]);
    expect(statusText()).toBe("No space left on device");

    // The control shows what the file holds again.
    await click("Port…");
    expect(chosen("Back up before Port")).toBe("Default (on)");
  });
});
