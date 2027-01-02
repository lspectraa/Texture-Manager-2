/**
 * @vitest-environment jsdom
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  defaultShowcaseState,
  type ShowcaseExportRequest,
  type ShowcasePreview,
  type ShowcaseRequestOptions,
  type ShowcaseState,
  type ShowcaseSummary,
} from "../../domain/showcase";
import { changeAppLanguage, initAppI18n } from "../../i18n";
import { ShowcaseToolPanel } from "./ShowcaseToolPanel";

/**
 * The page runs here as it does in the desktop app: through the real command wrappers, with
 * Tauri's `invoke` answered by `engine.commands`.
 */
type Args = Record<string, unknown>;

const engine = vi.hoisted(() => ({
  commands: {} as Record<string, (args: Record<string, unknown>) => unknown>,
  calls: [] as { command: string; args: Record<string, unknown> }[],
  listeners: new Map<string, (event: { payload: unknown }) => void>(),
  /** What the save dialog was asked, and its answer. */
  saveDialogs: [] as Record<string, unknown>[],
  saveTo: null as string | null,
}));

vi.mock("@tauri-apps/api/core", async (original) => ({
  ...(await original<typeof import("@tauri-apps/api/core")>()),
  invoke: async (command: string, args: Args = {}) => {
    engine.calls.push({ command, args });
    return (await engine.commands[command]?.(args)) ?? null;
  },
}));
vi.mock("@tauri-apps/api/event", async (original) => ({
  ...(await original<typeof import("@tauri-apps/api/event")>()),
  listen: async (event: string, handler: (event: { payload: unknown }) => void) => {
    engine.listeners.set(event, handler);
    return () => engine.listeners.delete(event);
  },
}));
vi.mock("../../services/tauriPicker", async (original) => ({
  ...(await original<typeof import("../../services/tauriPicker")>()),
  pickUserSaveFile: async (options: Record<string, unknown>) => {
    engine.saveDialogs.push(options);
    return engine.saveTo === null ? null : { path: engine.saveTo, needsCommit: false };
  },
}));

const NEBULA = "/gd/packs/Nebula";
const PAPER = "/gd/packs/Paper Cut";

const summaryOf = (packDir: string, change: Partial<ShowcaseSummary> = {}): ShowcaseSummary => ({
  packDir,
  name: packDir.split("/").pop() ?? "",
  author: "Tester",
  hasPackImage: true,
  compared: true,
  icons: [
    { kind: "cube", count: 3 },
    { kind: "ship", count: 1 },
  ],
  buttons: 12,
  sprites: 5,
  fonts: ["bigFont"],
  backgrounds: 2,
  grounds: 0,
  unchanged: 40,
  unreadable: [],
  ...change,
});

const SIZES = {
  fullSheet: [
    { scale: 100, width: 1920, height: 1400 },
    { scale: 200, width: 3840, height: 2800 },
  ],
  thumbnail: [
    { scale: 100, width: 1280, height: 720 },
    { scale: 150, width: 1920, height: 1080 },
  ],
};

let root: Root | null = null;
let container: HTMLDivElement | null = null;
let state: ShowcaseState;
let settingsOpened = 0;

function Page({ packDir }: { packDir: string }) {
  const [current, setCurrent] = useState<ShowcaseState>({ ...defaultShowcaseState(), packDir });
  state = current;
  return (
    <ShowcaseToolPanel
      state={current}
      onStateChange={setCurrent}
      pickFolder={async (assign) => assign(PAPER)}
      onOpenSettings={() => {
        settingsOpened += 1;
      }}
    />
  );
}

const text = (node: Element | null | undefined): string => (node?.textContent ?? "").replace(/\s+/g, " ").trim();
const all = <T extends Element = HTMLElement>(selector: string): T[] => [...document.querySelectorAll<T>(selector)];
const page = (): HTMLElement => document.querySelector<HTMLElement>('[data-testid="showcase"]') as HTMLElement;
const picture = (): HTMLImageElement | null => document.querySelector('[data-testid="showcase"] img');
const calls = (command: string): Args[] =>
  engine.calls.filter((call) => call.command === command).map(({ args }) => args);
const lastOptions = (): ShowcaseRequestOptions =>
  calls("showcase_preview").slice(-1)[0]?.options as ShowcaseRequestOptions;

function named<T extends HTMLElement = HTMLElement>(selector: string, name: string): T {
  const found = all<T>(selector).find((node) => text(node) === name || node.getAttribute("aria-label") === name);
  if (!found) {
    throw new Error(`no ${selector} named ${name}`);
  }
  return found;
}
const button = (name: string): HTMLButtonElement => named<HTMLButtonElement>("button", name);
const checkbox = (name: string): HTMLInputElement => {
  const found = all<HTMLLabelElement>("label").find((node) => text(node).startsWith(name));
  const input = found?.querySelector("input") ?? document.getElementById(found?.htmlFor ?? "");
  if (!input) {
    throw new Error(`no checkbox ${name}`);
  }
  return input as HTMLInputElement;
};
const field = (label: string): HTMLInputElement => {
  const found = all<HTMLInputElement>('input[type="text"], input:not([type])').find(
    (input) => text(input.labels?.[0]) === label || input.getAttribute("aria-label") === label,
  );
  if (!found) {
    throw new Error(`no field ${label}`);
  }
  return found;
};

const folder = (): HTMLInputElement =>
  document.querySelector<HTMLInputElement>('input[placeholder="C:/path/to/texturepack"]') as HTMLInputElement;

async function click(node: HTMLElement): Promise<void> {
  await act(async () => {
    node.click();
  });
}

async function type(input: HTMLInputElement, value: string): Promise<void> {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function until(what: string, check: () => unknown): Promise<void> {
  const end = Date.now() + 5000;
  while (!check()) {
    if (Date.now() > end) {
      throw new Error(`waited in vain for ${what}`);
    }
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
  }
}

async function open(packDir: string): Promise<void> {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root?.render(<Page packDir={packDir} />);
  });
}

/** Opens the page with a pack and waits for its picture. */
async function openDrawn(packDir = NEBULA): Promise<void> {
  await open(packDir);
  await until("the picture", picture);
}

beforeEach(async () => {
  await initAppI18n("en");
  Element.prototype.scrollIntoView = () => undefined;
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    },
  );
  (window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = {};
  settingsOpened = 0;
  Object.assign(engine, { calls: [], saveDialogs: [], saveTo: null });
  engine.listeners.clear();
  engine.commands = {
    list_installed_packs: () => [
      { id: "a", folderName: "Paper Cut", path: PAPER, metadata: null },
      { id: "b", folderName: "nebula", path: NEBULA, metadata: { name: "Nebula", author: "Tester" } },
    ],
    showcase_begin: () => calls("showcase_begin").length,
    showcase_scan: ({ packDir }) => summaryOf(String(packDir)),
    showcase_preview: ({ options }): ShowcasePreview => {
      const { preset } = options as ShowcaseRequestOptions;
      return {
        dataUrl: `data:image/png;base64,${btoa(preset)}`,
        sizes: preset === "fullSheet" ? SIZES.fullSheet : SIZES.thumbnail,
        lacksPackBackground: false,
      };
    },
    showcase_export: ({ request }) => {
      const { dest, scale } = request as ShowcaseExportRequest;
      return { path: dest, width: 19.2 * scale, height: 14 * scale, bytes: 2_621_440 };
    },
  };
});

afterEach(async () => {
  await act(async () => {
    root?.unmount();
  });
  root = null;
  container?.remove();
  container = null;
  vi.unstubAllGlobals();
  delete (window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
});

describe("choosing a pack", () => {
  it("starts empty, asks the engine nothing and offers nothing to export", async () => {
    await open("");
    await until("the library", () => all("button[aria-haspopup]").length > 0);
    expect(text(page())).toContain("Choose a pack to make a picture of what it changes.");
    expect(calls("showcase_scan")).toEqual([]);
    expect(calls("showcase_preview")).toEqual([]);
    expect(button("Export…").disabled).toBe(true);
  });

  it("lists the library by name and reads the chosen pack", async () => {
    await open("");
    await until("the library", () => all('[aria-label="From the library"]').length > 0);
    await click(named("button", "From the library"));
    const entries = all('[role="option"]').map((node) => text(node));
    expect(entries).toEqual(["Choose a pack…", "NebulaTester", "Paper Cut"]);
    await click(all('[role="option"]')[1]);
    await until("the picture", picture);
    expect(calls("showcase_scan")).toEqual([{ turn: 1, packDir: NEBULA }]);
    expect(folder().value).toBe(NEBULA);
  });

  it("reads a folder that is picked, and one that is typed once the typing pauses", async () => {
    await open("");
    await click(button("Browse"));
    await until("the picture", picture);
    expect(calls("showcase_scan")).toEqual([{ turn: 1, packDir: PAPER }]);
    for (const typed of ["/gd/packs/N", "/gd/packs/Ne", NEBULA]) {
      await type(folder(), typed);
    }
    await until("the second pack", () => calls("showcase_scan").length > 1);
    await until("its picture", picture);
    expect(calls("showcase_scan")).toEqual([
      { turn: 1, packDir: PAPER },
      { turn: 2, packDir: NEBULA },
    ]);
  });

  it("lets the pack go when the page closes", async () => {
    await openDrawn();
    expect(calls("showcase_close")).toEqual([]);
    await act(async () => {
      root?.render(null);
    });
    expect(calls("showcase_close")).toHaveLength(1);
  });
});

describe("reading a pack", () => {
  it("shows how far it is, and can be stopped and started again", async () => {
    let refuse = (_: string): void => undefined;
    engine.commands.showcase_scan = () => new Promise((_, reject) => (refuse = reject));
    engine.commands.showcase_cancel = () => refuse("operation cancelled");
    await open(NEBULA);
    await until("the scan", () => engine.listeners.has("showcase-progress") && calls("showcase_scan")[0]);
    await act(async () => {
      engine.listeners.get("showcase-progress")?.({ payload: { stage: "planning", done: 5, total: 20 } });
    });
    const bar = document.querySelector("progress");
    expect(text(page())).toContain("Looking through the pack: 5 of 20");
    expect([bar?.value, bar?.max]).toEqual([5, 20]);
    await act(async () => {
      engine.listeners.get("showcase-progress")?.({ payload: { stage: "reading", done: 30, total: 120 } });
    });
    expect(text(page())).toContain("Reading the pack: 30 of 120");
    expect([bar?.value, bar?.max]).toEqual([30, 120]);

    await click(button("Stop"));
    await until("the end of the scan", () => page().dataset.pack === "failed");
    expect(text(page())).toContain("Reading was stopped.");
    expect(calls("showcase_preview")).toEqual([]);

    engine.commands.showcase_scan = () => summaryOf(NEBULA);
    await click(button("Read again"));
    await until("the picture", picture);
  });

  it("can be stopped in the pause before it starts", async () => {
    await open("");
    await type(folder(), NEBULA);
    await click(button("Stop"));
    expect(page().dataset.pack).toBe("failed");
    expect(text(page())).toContain("Reading was stopped.");
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 400));
    });
    expect(calls("showcase_scan")).toEqual([]);
    await click(button("Read again"));
    await until("the picture", picture);
    expect(calls("showcase_scan")).toHaveLength(1);
  });

  it("asks for no scan when the page closes while one is starting", async () => {
    let begin = (_: number): void => undefined;
    engine.commands.showcase_begin = () => new Promise((resolve) => (begin = resolve));
    await open(NEBULA);
    await until("the turn", () => calls("showcase_begin")[0]);
    await act(async () => {
      root?.render(null);
    });
    await act(async () => begin(1));
    expect(calls("showcase_close").length).toBeGreaterThan(0);
    expect(calls("showcase_scan")).toEqual([]);
  });

  it("drops the answer about a pack that is no longer chosen", async () => {
    let answer = (_: ShowcaseSummary): void => undefined;
    engine.commands.showcase_scan = ({ packDir }) =>
      packDir === NEBULA ? new Promise((resolve) => (answer = resolve)) : summaryOf(PAPER);
    await open(NEBULA);
    await until("the first scan", () => calls("showcase_scan")[0]);
    await click(button("Browse"));
    await until("the picture", picture);
    await act(async () => answer(summaryOf(NEBULA, { name: "Late" })));
    expect(state.options.title).toBe("Paper Cut");
    expect(picture()?.alt).toBe("Showcase of Paper Cut");
  });

  it("says why a folder could not be read, in words the app has", async () => {
    engine.commands.showcase_scan = () => {
      throw "invalid path: pack directory does not exist";
    };
    await open("/nowhere");
    await until("the refusal", () => page().dataset.pack === "failed");
    expect(text(document.querySelector('[role="alert"]'))).toContain("There is no folder at this path.");
    expect(text(page())).toContain("The pack could not be read.");
  });

  it("says what was left out, and lists files it could not read", async () => {
    engine.commands.showcase_scan = () => summaryOf(NEBULA, { unreadable: ["icons/player_01-uhd.plist"] });
    await openDrawn();
    expect(text(page())).toContain("40 pieces look the same as in your Geometry Dash and are left out.");
    expect(text(page())).toContain("1 file could not be read");
    expect(text(document.querySelector(".tm-sc-unreadable li"))).toBe("icons/player_01-uhd.plist");
  });

  it("tells the user when there is no Geometry Dash to compare with, and where to set it", async () => {
    engine.commands.showcase_scan = () => summaryOf(NEBULA, { compared: false, unchanged: 0 });
    await openDrawn();
    expect(text(page())).toContain("Geometry Dash was not found, so the pack could not be compared with it.");
    await click(button("Open Settings"));
    expect(settingsOpened).toBe(1);
  });

  it("draws nothing for a pack that changes nothing", async () => {
    engine.commands.showcase_scan = () =>
      summaryOf(NEBULA, { icons: [], buttons: 0, sprites: 0, fonts: [], backgrounds: 0, grounds: 0 });
    await open(NEBULA);
    await until("the pack", () => page().dataset.pack === "ready");
    expect(text(page())).toContain("that differ from your Geometry Dash.");
    expect(calls("showcase_preview")).toEqual([]);
    expect(button("Export…").disabled).toBe(true);
  });
});

describe("the options", () => {
  it("fill in the pack's name and author, and keep what the user types", async () => {
    await openDrawn();
    expect(lastOptions()).toMatchObject({ title: "Nebula", byline: "by Tester" });
    await type(field("Pack name"), "My own title");
    await until("the new title", () => lastOptions().title === "My own title");

    // The same pack read again leaves the words alone, another pack brings its own.
    await type(folder(), "/gd/packs");
    await type(folder(), NEBULA);
    await until("the second read", () => calls("showcase_scan").length === 2 && page().dataset.pack === "ready");
    expect(state.options.title).toBe("My own title");
    engine.commands.showcase_scan = ({ packDir }) => summaryOf(String(packDir), { author: "" });
    await click(button("Browse"));
    await until("the other pack", () => state.options.title === "Paper Cut");
    expect(state.options.byline).toBe("");
  });

  it("reach the engine, each of them", async () => {
    await openDrawn();
    await click(named('[role="radio"]', "Thumbnail"));
    await click(checkbox("Buttons (12)"));
    await click(checkbox("Pack picture"));
    await click(checkbox("Watermark"));
    await click(checkbox("Glow"));
    await type(field("Author line"), "von mir");
    await click(named('[role="radio"]', "Solid"));
    await until("the last option", () => lastOptions().background.kind === "solid");
    expect(lastOptions()).toMatchObject({
      preset: "thumbnail",
      sections: ["icons", "sprites", "fonts", "backgrounds", "grounds"],
      byline: "von mir",
      packImage: false,
      watermark: false,
      iconColors: { primary: "#7DFF00", secondary: "#00FFFF", glow: false },
      background: { kind: "solid", color: "#1B1F33" },
    });
    expect(lastOptions().labels).toMatchObject({ icons: "Icons", watermark: "Made with Texture Manager 2" });
  });

  it("offer no section and no picture that the pack does not have", async () => {
    engine.commands.showcase_scan = () => summaryOf(NEBULA, { hasPackImage: false });
    await openDrawn();
    expect(checkbox("Grounds (0)").disabled).toBe(true);
    expect(checkbox("Icons (4)").disabled).toBe(false);
    expect(checkbox("Pack picture").disabled).toBe(true);
    expect(text(page())).toContain("This pack has no pack.png.");
  });

  it("say when the pack has no background to blur, and offer the gradient's colors instead", async () => {
    await openDrawn();
    await click(named('[role="radio"]', "From pack"));
    await until("the picture", () => lastOptions().background.kind === "pack");
    expect(text(page())).toContain("A background of the pack, blurred.");
    expect(text(page())).not.toContain("First color");

    const draw = engine.commands.showcase_preview;
    engine.commands.showcase_preview = (args) => ({ ...(draw(args) as ShowcasePreview), lacksPackBackground: true });
    await click(checkbox("Watermark"));
    await until("the hint", () => text(page()).includes("This pack has no background of its own"));
    expect(text(page())).toContain("First color");
  });

  it("draw the picture again in the language of the app", async () => {
    await openDrawn();
    await act(async () => {
      await changeAppLanguage("de");
    });
    await until("the German picture", () => lastOptions().labels.watermark !== "Made with Texture Manager 2");
    expect(lastOptions().title).toBe("Nebula");
  });

  it("keep the last picture on screen when one cannot be drawn, and say why", async () => {
    await openDrawn();
    const shown = picture()?.src;
    engine.commands.showcase_preview = () => {
      throw "no pack is open";
    };
    await click(checkbox("Watermark"));
    await until("the reason", () => page().querySelector('.tm-sc-stage [role="alert"]'));
    expect(text(page())).toContain("The pack is no longer open. Read it again.");
    expect(picture()?.src).toBe(shown);
  });

  it("skip the pictures between two changes while one is being drawn", async () => {
    await openDrawn();
    const before = calls("showcase_preview").length;
    let finish = (): void => undefined;
    const draw = engine.commands.showcase_preview;
    engine.commands.showcase_preview = async (args) => {
      await new Promise<void>((resolve) => (finish = resolve));
      return draw(args);
    };
    await type(field("Pack name"), "A");
    // The queue lets the page paint after a picture, so the next one can start a little later.
    await until("the first change", () => lastOptions().title === "A");
    for (const title of ["AB", "ABC", "ABCD"]) {
      await type(field("Pack name"), title);
    }
    expect(calls("showcase_preview")).toHaveLength(before + 1);
    await act(async () => finish());
    await until("the last change", () => lastOptions().title === "ABCD");
    expect(calls("showcase_preview")).toHaveLength(before + 2);
    await act(async () => finish());
  });
});

describe("the export", () => {
  it("asks where to save, writes this picture and offers its folder", async () => {
    await openDrawn();
    engine.saveTo = "/home/me/Pictures/Nebula showcase 3840x2800.jpg";
    await click(named('[role="radio"]', "JPG"));
    await click(named("button", "Size in pixels"));
    expect(all('[role="option"]').map((node) => text(node))).toEqual(["1920 × 1400", "3840 × 2800"]);
    await click(all('[role="option"]')[1]);
    await click(button("Export…"));
    await until("the file", () => text(page()).includes("Saved"));

    expect(engine.saveDialogs).toEqual([
      {
        title: "Save the showcase",
        defaultName: "Nebula showcase 3840x2800.jpg",
        extensions: ["jpg"],
        filterName: "JPG image",
      },
    ]);
    expect(calls("showcase_export")).toEqual([
      { request: { dest: engine.saveTo, format: "jpg", scale: 200, options: lastOptions() } },
    ]);
    expect(text(page())).toContain("Saved Nebula showcase 3840x2800.jpg (3840 × 2800, 2.5 MB)");
    await click(button("Open folder"));
    // The engine knows where the file went. It is asked without a path.
    expect(calls("showcase_open_folder")).toEqual([{}]);
    expect(text(page())).not.toContain("The folder could not be opened.");
    engine.commands.showcase_open_folder = () => {
      throw "invalid path: the folder to save in does not exist";
    };
    await click(button("Open folder"));
    expect(text(page())).toContain("The folder could not be opened. The folder to save in does not exist.");
  });

  it("no longer says what was saved once the picture, its format or its size is another", async () => {
    await openDrawn();
    engine.saveTo = "/home/me/Pictures/a.png";
    const exported = async (): Promise<void> => {
      await click(button("Export…"));
      await until("the file", () => text(page()).includes("Saved a.png"));
    };
    const gone = (): Promise<void> => until("the end of the message", () => !text(page()).includes("Saved a.png"));

    await exported();
    await click(checkbox("Watermark"));
    await gone();
    await exported();
    await click(named('[role="radio"]', "JPG"));
    await gone();
    await exported();
    await click(named("button", "Size in pixels"));
    await click(all('[role="option"]')[1]);
    await gone();
    await exported();
    await click(button("Browse"));
    await gone();
    expect(text(page())).toContain("Only the picture is saved.");
  });

  it("does not say that an earlier picture was saved when its export ends late, but that it failed", async () => {
    await openDrawn();
    engine.saveTo = "/home/me/Pictures/a.png";
    const write = engine.commands.showcase_export;
    let finish = (): void => undefined;
    let fail = (_: string): void => undefined;
    engine.commands.showcase_export = (args) =>
      new Promise((resolve, reject) => {
        finish = () => resolve(write(args));
        fail = reject;
      });
    const changedMeanwhile = async (count: number): Promise<void> => {
      await click(button("Export…"));
      await until("the export", () => calls("showcase_export").length === count);
      expect(button("Saving…").disabled).toBe(true);
      await click(checkbox("Watermark"));
    };

    await changedMeanwhile(1);
    await act(async () => finish());
    await until("the end of the export", () => !text(page()).includes("Saving…"));
    expect(text(page())).not.toContain("Saved a.png");
    expect(text(page())).toContain("Only the picture is saved.");

    await changedMeanwhile(2);
    await act(async () => fail("a folder already has this name"));
    await until("the refusal", () => text(page()).includes("The picture was not saved."));
  });

  it("goes back to the plain size for a layout that has no such size", async () => {
    await openDrawn();
    await click(named("button", "Size in pixels"));
    await click(all('[role="option"]')[1]);
    await click(named('[role="radio"]', "Thumbnail"));
    await until("the thumbnail", () => text(named("button", "Size in pixels")).includes("1280 × 720"));
    engine.saveTo = "/out/a.png";
    await click(button("Export…"));
    await until("the file", () => calls("showcase_export")[0]);
    expect(calls("showcase_export")[0]).toMatchObject({ request: { scale: 100, format: "png" } });
  });

  it("writes nothing when the dialog is closed", async () => {
    await openDrawn();
    await click(button("Export…"));
    await until("the dialog", () => engine.saveDialogs[0]);
    expect(calls("showcase_export")).toEqual([]);
    expect(text(page())).toContain("Only the picture is saved.");
    expect(button("Export…").disabled).toBe(false);
  });

  it("says why a file could not be written", async () => {
    await openDrawn();
    engine.saveTo = `${NEBULA}/showcase.png`;
    engine.commands.showcase_export = () => {
      throw "invalid path: choose a place outside the pack folder";
    };
    await click(button("Export…"));
    await until("the refusal", () => text(page()).includes("The picture was not saved."));
    expect(text(page())).toContain("Choose a place outside the pack’s folder.");
  });
});
