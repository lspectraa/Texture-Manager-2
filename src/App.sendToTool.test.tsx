/**
 * @vitest-environment jsdom
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "./App";
import { PACK_TOOLS } from "./config/packTools";
import type { AppToolId } from "./config/toolNavigation";
import {
  DEFAULT_APP_SETTINGS_VIEW,
  type AppSettingsView,
  type SaveAppSettingsRequest,
} from "./domain/settings";
import i18n, { initAppI18n } from "./i18n";

type InvokeArgs = Record<string, unknown>;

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
vi.mock("@tauri-apps/api/event", () => ({ listen: async () => () => undefined }));
vi.mock("@tauri-apps/api/webview", () => ({
  getCurrentWebview: () => ({ onDragDropEvent: async () => () => undefined }),
}));
vi.mock("./services/tauriWindowControls", () => ({
  tauriWindowControls: () => null,
  tauriWindowClose: () => null,
}));
vi.mock("./services/tauriPicker", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./services/tauriPicker")>()),
  pickUserFile: async () => "/music/theme.wav",
}));
vi.mock("./utils/platform", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./utils/platform")>()),
  isTauriRuntime: () => true,
}));

const PACK_DIR = "/gd/packs/Demo";
const GAME_SHEET = "/gd/geode/resources/geode.loader/BlankSheet-uhd.plist";
const BACKUP_LABEL = "Back up the pack first";

let settings: AppSettingsView;
let root: Root | null = null;
let container: HTMLDivElement | null = null;

async function flush(ms = 0): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
}

async function until<T>(what: string, find: () => T | null | undefined): Promise<T> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const found = find();
    if (found) {
      return found;
    }
    await flush(20);
  }
  throw new Error(`not shown: ${what}`);
}

const withText = (selector: string, text: string): HTMLElement | undefined =>
  [...document.querySelectorAll<HTMLElement>(selector)].find(
    (node) => node.textContent?.trim() === text,
  );

async function click(what: string, find: () => HTMLElement | null | undefined): Promise<void> {
  const target = await until(what, find);
  await act(async () => {
    target.click();
  });
  await flush();
}

const label = (tool: AppToolId): string => i18n.t(`navigation:tools.${tool}.label`);

const callsTo = (command: string): InvokeArgs[] =>
  backend.calls.filter((call) => call.command === command).map(({ args }) => args);

/** Opens the library from whatever page is open, and sends the pack from its menu. */
async function sendTo(tool: AppToolId, pack = "Demo"): Promise<void> {
  await click("dock: installer", () =>
    document.querySelector<HTMLElement>('[data-tool-id="texturePackInstaller"]'),
  );
  if (!document.querySelector(".tm-pack-library-card-main")) {
    await click("tab: library", () => withText('[role="tab"]', "Library"));
  }
  const card = await until("pack", () =>
    [...document.querySelectorAll<HTMLElement>(".tm-pack-library-card-main")].find((node) =>
      node.textContent?.includes(pack),
    ),
  );
  await act(async () => {
    card.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
  });
  await click("Send to tool", () => withText('[role="menuitem"]', "Send to tool"));
  await click(label(tool), () =>
    withText('[role="menu"] [role="menu"] [role="menuitem"]', label(tool)),
  );
}

const SOUNDS = { packDir: PACK_DIR, gameFolder: "", replacements: [], unused: [], incomplete: false };

/** Chooses a file for a sound of the Audio tool, and opens the window that writes it. */
async function sendASound(): Promise<void> {
  await click("sound", () => document.querySelector<HTMLElement>('.tm-au-row[data-audio-slot="menuLoop"]'));
  await click("file", () => withText("button", "Choose file…"));
  await click("write", () =>
    document.querySelector<HTMLElement>('[data-audio-write="open"]:not(:disabled)'),
  );
}

const folderFields = (): string[] =>
  [...document.querySelectorAll<HTMLInputElement>(".tm-tool-main input")].map(({ value }) => value);

const backupChoice = (): string | null | undefined =>
  document.querySelector(
    `[role="radiogroup"][aria-label="${BACKUP_LABEL}"] button[aria-checked="true"]`,
  )?.textContent;

beforeEach(async () => {
  await initAppI18n("en");
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    },
  );
  // Not in jsdom; the dock scrolls to the open tool.
  Element.prototype.scrollTo = () => undefined;
  window.localStorage.clear();
  settings = {
    ...DEFAULT_APP_SETTINGS_VIEW,
    geometryDashFound: true,
    geometryDashResolved: "/gd",
    onboardingVersion: 99,
  };
  backend.calls = [];
  backend.commands = {
    get_app_settings: () => settings,
    save_app_settings: ({ request }) => {
      const { packBackupModes } = request as SaveAppSettingsRequest;
      settings = {
        ...settings,
        packBackupModes: { ...settings.packBackupModes, ...packBackupModes },
      };
      return settings;
    },
    list_installed_packs: () => [
      { id: "tester.demo", folderName: "Demo", path: PACK_DIR, metadata: null },
    ],
    read_pack_metadata: () => ({ metadata: null, packPngPath: null }),
    read_texture_loader_applied: () => ({
      savedJsonPath: "/gd/saved.json",
      modSaveDir: "/gd",
      supported: true,
      entries: [],
    }),
    library_pack_of_folder: ({ dir }) =>
      dir === PACK_DIR || String(dir).startsWith(`${PACK_DIR}/`) ? PACK_DIR : null,
    menu_recolor_default_input_cmd: () => ({ inputDir: "/cache/menu", sheetStem: "x-uhd" }),
    menu_recolor_discover_cmd: () => [],
    geode_buttons_default_input_dir_cmd: () => "/gd/geode/resources/geode.loader",
    geode_buttons_autoselect_plist_cmd: () => `${PACK_DIR}/geode.loader/BlankSheet-uhd.plist`,
    geode_buttons_target_index_cmd: () => [],
    audio_scan_pack: () => SOUNDS,
  };
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root?.render(<App initialSettings={Promise.resolve(settings)} />);
  });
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

describe("Send to tool", () => {
  // Showcase writes no pack, so it has no output folder. It has a test of its own below.
  const packWriters = PACK_TOOLS.filter(({ id }) => id !== "showcase");
  it.each(packWriters)("opens $id with the pack as input and output", async ({ id, backup }) => {
    await sendTo(id);
    await until("pack in the folder fields", () => folderFields().includes(PACK_DIR));
    if (id === "geodeButtons") {
      // Its input is a sheet, the one of the pack.
      expect(folderFields()).toContain(`${PACK_DIR}/geode.loader/BlankSheet-uhd.plist`);
      expect(callsTo("geode_buttons_target_index_cmd").pop()).toMatchObject({
        useGameFilesCache: false,
      });
    } else if (id === "audio") {
      // It changes the pack it reads, so there is one folder. The backup choice is in the window
      // that shows the changes before they are written.
      expect(folderFields().filter((value) => value === PACK_DIR)).toHaveLength(1);
      await sendASound();
    } else {
      expect(folderFields().slice(0, 2)).toEqual([PACK_DIR, PACK_DIR]);
    }

    if (backup) {
      await until("backup choice", backupChoice);
      expect(backupChoice()).toBe("Default (on)");
      expect(document.body.textContent).toContain("A copy of the pack is saved");
    } else {
      await until("note", () => document.querySelector('.tm-tool-pack-backup[role="note"]'));
      expect(backupChoice()).toBeUndefined();
    }
    expect(callsTo("save_app_settings")).toEqual([]);
  });

  it("opens showcase with the pack read and drawn", async () => {
    backend.commands.showcase_begin = () => callsTo("showcase_begin").length;
    backend.commands.showcase_scan = ({ packDir }) => ({
      packDir,
      name: "Demo",
      author: "Tester",
      hasPackImage: false,
      compared: true,
      icons: [{ kind: "cube", count: 2 }],
      buttons: 3,
      sprites: 0,
      fonts: [],
      backgrounds: 0,
      grounds: 0,
      unchanged: 7,
      unreadable: [],
    });
    backend.commands.showcase_preview = () => ({
      dataUrl: "data:image/png;base64,AA==",
      sizes: [{ scale: 100, width: 1920, height: 900 }],
      lacksPackBackground: false,
    });
    await sendTo("showcase");
    const picture = await until("picture", () =>
      document.querySelector<HTMLImageElement>('[data-testid="showcase"] img'),
    );
    expect(picture.alt).toBe("Showcase of Demo");
    expect(callsTo("showcase_scan")).toEqual([{ turn: 1, packDir: PACK_DIR }]);
    expect(folderFields()).toContain(PACK_DIR);
    expect(callsTo("showcase_preview").pop()).toMatchObject({
      options: { title: "Demo", byline: "by Tester", preset: "fullSheet" },
    });
    // Nothing is written to the pack, so there is no backup to choose and none to explain.
    expect(document.querySelector(".tm-tool-pack-backup")).toBeNull();
    expect(callsTo("save_app_settings")).toEqual([]);

    // Another tool and back: the pack is still chosen, and is read again.
    await click("home", () => withText(".tm-dock-lab", "Home")?.closest("button"));
    await until("closed", () => callsTo("showcase_close")[0]);
    await click("dock: showcase", () =>
      document.querySelector<HTMLElement>('[data-tool-id="showcase"]'),
    );
    await until("second read", () => callsTo("showcase_scan")[1]);
    expect(callsTo("showcase_scan")[1]).toEqual({ turn: 2, packDir: PACK_DIR });
  });

  it("keeps the pack when Menu Recolor and Geode Sprites are opened again", async () => {
    for (const id of ["menuRecolor", "geodeButtons"] as const) {
      await sendTo(id);
      await until("pack", () => folderFields().includes(PACK_DIR));
      await click("home", () => withText(".tm-dock-lab", "Home")?.closest("button"));
      await click(`dock: ${id}`, () =>
        document.querySelector<HTMLElement>(`[data-tool-id="${id}"]`),
      );
      await until("pack", () => folderFields().includes(PACK_DIR));
    }
    expect(callsTo("menu_recolor_default_input_cmd")).toEqual([]);
    expect(callsTo("geode_buttons_default_input_dir_cmd")).toEqual([]);
  });

  it("asks before another pack takes the place of sounds that are not written", async () => {
    const other = { id: "tester.other", folderName: "Other", path: "/gd/packs/Other", metadata: null };
    const list = backend.commands.list_installed_packs;
    backend.commands.list_installed_packs = (args) => [...(list(args) as unknown[]), other];
    await sendTo("audio");
    await until("sounds", () => document.querySelector(".tm-au-row"));
    await sendASound();
    await click("cancel", () => withText(".tm-mm-dialog button", "Cancel"));
    const change = (): Element | null => document.querySelector('.tm-au-row[data-audio-state="added"]');

    // The pack that is open there already loses nothing.
    await sendTo("audio");
    await until("the change", change);
    expect(document.querySelector('[data-unsaved="discard"]')).toBeNull();

    await sendTo("audio", "Other");
    await click("stay", () => withText(".tm-mm-dialog button", "Cancel"));
    expect(callsTo("audio_scan_pack").map(({ packDir }) => packDir)).not.toContain(other.path);
    await sendTo("audio", "Other");
    await click("discard", () => document.querySelector<HTMLElement>('[data-unsaved="discard"]'));
    await until("the other pack", () => folderFields().includes(other.path));
    await until("sounds", () => document.querySelector(".tm-au-row"));
    expect(change()).toBeNull();
  });

  it("takes the game's sheet for a pack without Geode buttons, and writes where Geode reads", async () => {
    backend.commands.geode_buttons_autoselect_plist_cmd = () => GAME_SHEET;
    await sendTo("geodeButtons");
    await until("output in the pack", () => folderFields().includes(`${PACK_DIR}/geode.loader`));
    expect(folderFields()).toContain(GAME_SHEET);
    expect(document.body.textContent).toContain("“Demo” has no Geode button sheet yet");
    await until("backup choice", backupChoice);
    // The paths section of this tool scrolls, so the choice is beside the Run button.
    expect(document.querySelectorAll(".tm-tool-pack-backup")).toHaveLength(1);
    expect(document.querySelector(".tm-tool-runbar .tm-tool-pack-backup")).not.toBeNull();
  });

  it("shows the backup choice only for a folder of the library, as the settings say", async () => {
    settings = { ...settings, backupBeforePackChanges: false };
    await act(async () => {
      root?.render(<App key="again" initialSettings={Promise.resolve(settings)} />);
    });
    await sendTo("merger");
    await until("backup choice", backupChoice);
    expect(backupChoice()).toBe("Default (off)");
    expect(document.body.textContent).toContain("No copy is saved");

    const output = document.querySelectorAll<HTMLInputElement>(".tm-tool-main input")[1];
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(
        output,
        "/elsewhere/out",
      );
      output.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(backupChoice()).toBeUndefined();
    await until("lookup", () =>
      callsTo("library_pack_of_folder").some(({ dir }) => dir === "/elsewhere/out"),
    );
    await flush();
    expect(backupChoice()).toBeUndefined();
  });

  it("saves the backup choice before the tool runs", async () => {
    await sendTo("porter");
    await until("backup choice", backupChoice);
    let finishSave = (): void => undefined;
    const waiting = new Promise<void>((resolve) => {
      finishSave = resolve;
    });
    const save = backend.commands.save_app_settings;
    backend.commands.save_app_settings = async (args) => {
      await waiting;
      return save(args);
    };
    backend.commands.run_operation = () => {
      throw "stopped here";
    };
    await click("Off", () =>
      [
        ...document.querySelectorAll<HTMLElement>(
          `[role="radiogroup"][aria-label="${BACKUP_LABEL}"] button`,
        ),
      ].find((node) => node.textContent === "Off"),
    );
    expect(document.body.textContent).toContain("No copy is saved");
    await click("run", () => document.querySelector<HTMLElement>(".tm-tool-runbar button"));
    expect(callsTo("run_operation")).toEqual([]);

    finishSave();
    await until("run", () => callsTo("run_operation")[0]);
    expect(callsTo("save_app_settings")).toEqual([
      { request: { packBackupModes: { porterSplitter: "off" } } },
    ]);
    expect(callsTo("run_operation")[0].request).toMatchObject({
      kind: "porterSplitter",
      inputDir: PACK_DIR,
      outputDir: PACK_DIR,
    });
    // Another tool keeps its own choice.
    expect(settings.packBackupModes.massFx).toBe("default");
  });
});
