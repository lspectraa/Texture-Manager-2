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
import { TexturePackInstallerToolPanel } from "./TexturePackInstallerToolPanel";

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

const shell = vi.hoisted(() => ({ mobile: false }));

/** The native focus event of the window. */
const nativeFocus = vi.hoisted(() => ({ handlers: new Set<(focused: boolean) => void>() }));

vi.mock("../../services/tauriWindowControls", () => ({
  tauriWindowControls: () => ({
    onFocusChanged: async (handler: (focused: boolean) => void) => {
      nativeFocus.handlers.add(handler);
      return () => nativeFocus.handlers.delete(handler);
    },
  }),
}));

vi.mock("../../utils/platform", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../utils/platform")>()),
  isTauriRuntime: () => true,
  isMobileShell: () => shell.mobile,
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

/** What "Send to tool" asked the app to open. */
const sentTo: { tool: string; packDir: string }[] = [];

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
      onSendToTool={(tool, packDir) => sentTo.push({ tool, packDir })}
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
  shell.mobile = false;
  sentTo.length = 0;
  window.localStorage.clear();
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
        image: "GJ_GameSheet03-uhd.png",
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

/** Sends a key to the focused element, and a click for Enter as a browser does. */
async function press(key: string, init: KeyboardEventInit = {}): Promise<void> {
  const target = document.activeElement ?? document.body;
  await act(async () => {
    const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });
    if (target.dispatchEvent(event) && key === "Enter" && target instanceof HTMLButtonElement) {
      target.click();
    }
  });
  await flush();
}

async function rightClick(target: Element | null): Promise<void> {
  const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
  await act(async () => {
    target?.dispatchEvent(event);
  });
  await flush();
}

function menuLabels(menu = 0): (string | null)[] {
  const found = document.querySelectorAll('[role="menu"]')[menu];
  return [...(found?.querySelectorAll('[role="menuitem"]') ?? [])]
    .filter((node) => node.closest('[role="menu"]') === found)
    .map((node) => node.textContent);
}

describe("Library menu", () => {
  const TOOLS = [
    "Glow Maker",
    "Geode Sprites",
    "Menu Recolor",
    "Splitter",
    "Merger",
    "Porter",
    "Upscaler",
    "Randomizer",
    "Mass FX",
    "Converter",
  ];
  const card = (): HTMLElement =>
    document.querySelector<HTMLElement>(".tm-pack-library-card-main")!;

  it("opens with the menu key and Shift+F10 on a pack, and returns to it", async () => {
    await renderLibrary();
    card().focus();
    for (const [key, shiftKey] of [
      ["ContextMenu", false],
      ["F10", true],
    ] as const) {
      await press(key, { shiftKey });
      expect(document.activeElement?.textContent).toBe("Browse sprites");
      await press("Escape");
      expect(document.querySelector('[role="menu"]')).toBeNull();
      expect(document.activeElement).toBe(card());
    }
    await press("F10");
    expect(document.querySelector('[role="menu"]')).toBeNull();
  });

  it("keeps its actions and sends the pack to the chosen tool", async () => {
    await renderLibrary();
    await rightClick(card());
    expect(menuLabels()).toEqual([
      "Browse sprites",
      "Open folder",
      "Send to tool",
      "Convert to latest…",
      "Port…",
      "Split…",
      "Export zip…",
      "Duplicate…",
      "Apply to game",
      "Delete pack",
    ]);
    await press("s");
    await press("ArrowRight");
    expect(menuLabels(1)).toEqual(TOOLS);
    await press("p");
    await press("Enter");
    expect(sentTo).toEqual([{ tool: "porter", packDir: demoPack.path }]);
    expect(document.querySelector('[role="menu"]')).toBeNull();
  });

  it("lists the tools from the button of the selected pack too", async () => {
    await renderLibrary();
    await selectPack();
    await click("Send to tool");
    expect(menuLabels()).toEqual(TOOLS);
    await click("Merger");
    expect(sentTo).toEqual([{ tool: "merger", packDir: demoPack.path }]);
  });

  it("opens on a long press on a phone, without what is only on a computer", async () => {
    shell.mobile = true;
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const settle = async (): Promise<void> => {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1);
      });
    };
    try {
      await act(async () => {
        root?.render(<Harness />);
      });
      await settle();
      const touch = new Event("touchstart", { bubbles: true, cancelable: true });
      Object.defineProperty(touch, "touches", { value: [{ clientX: 20, clientY: 30 }] });
      await act(async () => {
        card().dispatchEvent(touch);
        await vi.advanceTimersByTimeAsync(499);
      });
      expect(document.querySelector('[role="menu"]')).toBeNull();
      await settle();
      expect(menuLabels()).toContain("Send to tool");
      expect(menuLabels()).not.toContain("Open folder");
      expect(menuLabels()).not.toContain("Convert to latest…");

      await act(async () => {
        buttons("Send to tool").pop()?.click();
      });
      expect(menuLabels()).toEqual([
        "Send to tool",
        ...TOOLS.filter((tool) => tool !== "Upscaler" && tool !== "Converter"),
      ]);
      await act(async () => {
        buttons("Mass FX").pop()?.click();
      });
      expect(sentTo).toEqual([{ tool: "massFx", packDir: demoPack.path }]);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("Open in an image editor", () => {
  const sprites: PackSprites = {
    sheets: [
      {
        path: "icons/player_01-uhd.plist",
        image: "icons/player_01-uhd.png",
        name: "player_01-uhd",
        folder: "icons",
        spriteNames: ["a_001.png", "b_001.png"],
      },
    ],
    images: ["GJ_gradientBG-uhd.png"],
    unreadable: [],
  };
  const SHEET_SPRITE = { sheet: "icons/player_01-uhd.plist", name: "a_001.png" };
  let editors: { detected: { id: string; name: string }[]; custom: unknown };

  const tile = (name: string): HTMLButtonElement | undefined =>
    [...document.querySelectorAll<HTMLButtonElement>(".tm-pack-sprite-tile")].find((node) =>
      node.textContent?.startsWith(name),
    );
  const openCalls = (): InvokeArgs[] => callsTo("open_pack_image");

  async function openBrowser(): Promise<void> {
    await renderLibrary();
    await selectPack();
    await click("Browse sprites");
  }

  beforeEach(() => {
    editors = {
      detected: [
        { id: "photoshop", name: "Photoshop" },
        { id: "gimp", name: "GIMP" },
      ],
      custom: null,
    };
    backend.commands.list_image_editors = () => editors;
    backend.commands.browse_pack_sprites = () => sprites;
    backend.commands.pack_sprite_thumbs = ({ sprites: asked }) =>
      (asked as PackSpriteRef[]).map(() => "data:image/png;base64,old");
  });

  it("lists the editors that were found and says what opens", async () => {
    await openBrowser();
    await rightClick(tile("a_001.png")!);
    const menu = document.querySelector('[role="menu"]');
    expect(menu?.textContent).toContain("player_01-uhd.png");
    expect(menu?.textContent).toContain("Opens the whole sheet this sprite is in.");
    expect(menuLabels()).toEqual(["Open in Photoshop", "Open in…"]);

    await click("Open in…");
    expect(menuLabels(1)).toEqual([
      "Photoshop",
      "GIMP",
      "Default app for PNG files",
      "Choose another app…",
    ]);
    await click("GIMP");
    expect(openCalls()).toEqual([
      { packDir: demoPack.path, sprite: SHEET_SPRITE, editor: "gimp" },
    ]);
    expect(document.querySelector('[role="status"].tm-tool-section-note')?.textContent).toContain(
      "Opened “player_01-uhd.png” in “GIMP”.",
    );

    // The one used last comes first, also in a file of its own, which has no note.
    await rightClick(tile("GJ_gradientBG-uhd.png")!);
    expect(menuLabels()).toEqual(["Open in GIMP", "Open in…"]);
    expect(document.querySelector('[role="menu"]')?.textContent).not.toContain("whole sheet");
    await click("Open in GIMP");
    expect(openCalls()[1]).toEqual({
      packDir: demoPack.path,
      sprite: { sheet: null, name: "GJ_gradientBG-uhd.png" },
      editor: "gimp",
    });
  });

  it("offers the default app when no editor was found", async () => {
    editors = { detected: [], custom: null };
    await openBrowser();
    await rightClick(tile("a_001.png")!);
    expect(menuLabels()).toEqual(["Open in the default app", "Open in…"]);
    await click("Open in the default app");
    expect(openCalls()[0]).toMatchObject({ editor: "default" });
  });

  it("opens in a picked app, which is in the list afterwards", async () => {
    backend.commands.choose_image_editor = () => {
      editors = { ...editors, custom: { id: "custom", name: "Aseprite" } };
      return editors.custom;
    };
    await openBrowser();
    await rightClick(tile("a_001.png")!);
    await click("Open in…");
    await click("Choose another app…");
    expect(openCalls()[0]).toMatchObject({ editor: "custom" });
    await rightClick(tile("a_001.png")!);
    expect(menuLabels()).toEqual(["Open in Aseprite", "Open in…"]);

    // No app was picked.
    backend.commands.choose_image_editor = () => null;
    await click("Open in…");
    await click("Choose another app…");
    expect(openCalls()).toHaveLength(1);
  });

  it("says why an image could not be opened", async () => {
    backend.commands.open_pack_image = () => {
      throw "io error: The app could not be started: No such file";
    };
    await openBrowser();
    await rightClick(tile("a_001.png")!);
    await click("Open in Photoshop");
    expect(document.querySelector('[role="alert"]')?.textContent).toBe(
      "Could not open “player_01-uhd.png” in “Photoshop”. The app could not be started: No such file",
    );
    // An editor that failed is not the one to offer first.
    expect(window.localStorage).toHaveLength(0);
  });

  it("works with the keyboard alone", async () => {
    await openBrowser();
    const tabStops = (): (string | null)[] =>
      [...document.querySelectorAll('.tm-pack-sprite-tile[tabindex="0"]')].map(
        (node) => node.textContent,
      );
    expect(tabStops()).toEqual(["a_001.pngicons/player_01-uhd"]);
    tile("a_001.png")?.focus();
    await press("ArrowRight");
    expect(document.activeElement).toBe(tile("b_001.png"));
    expect(tabStops()).toEqual(["b_001.pngicons/player_01-uhd"]);
    await press("End");
    expect(document.activeElement).toBe(tile("GJ_gradientBG-uhd.png"));
    await press("ArrowRight");
    expect(document.activeElement).toBe(tile("GJ_gradientBG-uhd.png"));
    await press("Home");

    for (const [key, shiftKey] of [
      ["ContextMenu", false],
      ["F10", true],
      ["Enter", false],
    ] as const) {
      await press(key, { shiftKey });
      expect(document.activeElement?.textContent).toBe("Open in Photoshop");
      await press("Escape");
      expect(document.activeElement).toBe(tile("a_001.png"));
    }
    await press("ContextMenu");
    await press("Enter");
    expect(openCalls()).toEqual([
      { packDir: demoPack.path, sprite: SHEET_SPRITE, editor: "photoshop" },
    ]);
  });

  it("selects a sprite on a mouse click and opens nothing", async () => {
    await openBrowser();
    await act(async () => {
      tile("b_001.png")?.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));
    });
    expect(document.activeElement).toBe(tile("b_001.png"));
    expect(document.querySelector('[role="menu"]')).toBeNull();
  });

  it("shows what an editor saved when the window is used again", async () => {
    await openBrowser();
    const thumbs = (): string[] =>
      [...document.querySelectorAll("img.tm-menu-recolor-thumb")].map(
        (node) => node.getAttribute("src") ?? "",
      );
    const comeBack = async (): Promise<void> => {
      await act(async () => {
        window.dispatchEvent(new Event("focus"));
      });
      await flush();
    };
    await comeBack();
    expect(callsTo("refresh_pack_browser")).toEqual([{ packDir: demoPack.path }]);
    expect(callsTo("pack_sprite_thumbs")).toHaveLength(1);

    backend.commands.refresh_pack_browser = () => ({ ...sprites, images: [] });
    backend.commands.pack_sprite_thumbs = ({ sprites: asked }) =>
      (asked as PackSpriteRef[]).map(() => "data:image/png;base64,new");
    await comeBack();
    expect(thumbs()).toEqual(["data:image/png;base64,new", "data:image/png;base64,new"]);
    expect(tile("GJ_gradientBG-uhd.png")).toBeUndefined();

    // A pack that cannot be looked at right now stays as it is.
    backend.commands.refresh_pack_browser = () => {
      throw "io error: busy";
    };
    await comeBack();
    expect(thumbs()).toHaveLength(2);
    expect(document.querySelector('[role="alert"]')).toBeNull();

    await click("Refresh");
    expect(callsTo("browse_pack_sprites")).toHaveLength(2);
    expect(thumbs()).toHaveLength(3);
  });

  it("looks on the native focus event too, which comes when the page gets no focus", async () => {
    await openBrowser();
    const tell = async (focused: boolean): Promise<void> => {
      await act(async () => nativeFocus.handlers.forEach((handler) => handler(focused)));
      await flush();
    };
    await tell(false);
    expect(callsTo("refresh_pack_browser")).toHaveLength(0);
    await tell(true);
    expect(callsTo("refresh_pack_browser")).toEqual([{ packDir: demoPack.path }]);
    await click("Back to library");
    expect(nativeFocus.handlers.size).toBe(0);
  });

  it("is not there on a phone", async () => {
    shell.mobile = true;
    await renderLibrary();
    await act(async () => {
      document.querySelector<HTMLElement>(".tm-pack-library-card-more")?.click();
    });
    await click("Browse sprites");
    const shown = document.querySelector(".tm-pack-sprite-tile");
    expect(shown?.tagName).toBe("DIV");
    await rightClick(shown);
    expect(document.querySelector('[role="menu"]')).toBeNull();
    expect(callsTo("list_image_editors")).toEqual([]);
    window.dispatchEvent(new Event("focus"));
    expect(callsTo("refresh_pack_browser")).toEqual([]);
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

  it("names the tool page that changed the pack", async () => {
    backend.commands.list_installed_packs = () => [
      { ...changedPack, previousVersion: { ...changedPack.previousVersion, operation: "massFx" } },
    ];
    await renderLibrary();
    await selectPack();
    await click("Restore previous version…");
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain(
      "saved before Mass FX on Dec 29, 2026",
    );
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
    expect(stored).toMatchObject({ convertToNewVersion: "on", porterSplitter: "off" });

    await click("Port…");
    await click("Default (on)");
    expect(stored).toMatchObject({ convertToNewVersion: "on", porterSplitter: "default" });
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
