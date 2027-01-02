/**
 * @vitest-environment jsdom
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AudioAnalysis, AudioPack, AudioRecipe, AudioReplacement, AudioWriteRequest } from "../../domain/audio";
import { DEFAULT_APP_SETTINGS_VIEW } from "../../domain/settings";
import { useAudioSession, type AudioSession } from "../../hooks/useAudioSession";
import { initAppI18n } from "../../i18n";
import type { AudioPlayRequest } from "../../services/audioPlayer";
import type { AudioFileDrag } from "../../services/tauriAudio";
import { AudioToolPanel } from "./AudioToolPanel";
import { AudioLeavePrompt } from "./audio/AppParts";
import { ToolPackBackupContext } from "./ToolPackBackupField";

/**
 * The screen with the real command wrappers and model. Tauri's `invoke` is answered here, and the
 * player is a list of what it was asked to play.
 */
const engine = vi.hoisted(() => ({
  calls: [] as { command: string; args: Record<string, unknown> }[],
  commands: {} as Record<string, (args: Record<string, unknown>) => unknown>,
  progress: null as ((event: { payload: unknown }) => void) | null,
  drag: null as ((drag: unknown) => void) | null,
  played: [] as unknown[],
  position: null as number | null,
  picked: null as string | null,
  mobile: false,
}));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: async (command: string, args: Record<string, unknown> = {}) => {
    engine.calls.push({ command, args: structuredClone(args) });
    return structuredClone((await engine.commands[command]?.(args)) ?? null);
  },
}));
vi.mock("@tauri-apps/api/event", () => ({
  listen: async (_: string, handler: (event: { payload: unknown }) => void) => {
    engine.progress = handler;
    return () => {
      engine.progress = null;
    };
  },
}));
vi.mock("../../services/tauriAudio", async (original) => ({
  ...(await original<typeof import("../../services/tauriAudio")>()),
  onAudioFileDrag: (handler: (drag: unknown) => void) => {
    engine.drag = handler;
    return () => undefined;
  },
}));
vi.mock("../../services/tauriPicker", async (original) => ({
  ...(await original<typeof import("../../services/tauriPicker")>()),
  pickUserFile: vi.fn(async () => engine.picked),
}));
vi.mock("../../services/audioPlayer", () => ({
  AudioPlayer: class {
    play(request: unknown): void {
      engine.played.push(request);
    }
    stop(): void {
      engine.position = null;
    }
    position(): number | null {
      return engine.position;
    }
  },
}));
vi.mock("../../utils/platform", async (original) => ({
  ...(await original<typeof import("../../utils/platform")>()),
  isTauriRuntime: () => true,
  isMobileShell: () => engine.mobile,
}));

const DIR = "/gd/packs/Demo";
/** How long every sound is before it is edited: ten seconds. */
const FRAMES = 441_000;

const sound = (slot: string, name: string, more: Partial<AudioReplacement> = {}): AudioReplacement => ({
  slot,
  name,
  path: `${DIR}/${name}`,
  relative: name,
  bytes: 1000,
  modifiedMs: 5,
  header: { format: name.endsWith("mp3") ? "mp3" : "ogg", rate: 44100, channels: 2, seconds: 10 },
  caseDiffers: false,
  formatDiffers: false,
  ...more,
});

let pack: AudioPack;
let session: AudioSession;
let root: Root;
let container: HTMLDivElement;
const settingsSaved = vi.fn(async () => undefined);
const pickFolder = vi.fn();

/** An engine whose sounds are at -20 LUFS with peaks at -4 dBTP. */
const analyze = ({ recipe }: { recipe: AudioRecipe }): AudioAnalysis => {
  const { enabled, targetLufs, peakLimit } = recipe.normalize;
  const frames = recipe.edits.reduce(
    (length, edit) => (edit.type === "trim" ? edit.end - edit.start : edit.type === "cut" ? length - (edit.end - edit.start) : length),
    FRAMES,
  );
  const gainDb = enabled ? Math.min(targetLufs + 20, peakLimit + 4) : 0;
  const now = { lufs: -20, truePeak: -4 };
  return {
    format: "wav",
    rate: 44100,
    channels: 2,
    sourceFrames: FRAMES,
    source: now,
    frames,
    edited: now,
    result: { lufs: -20 + gainDb, truePeak: -4 + gainDb },
    gainDb,
    peakLimited: enabled && targetLufs + 20 > peakLimit + 4,
    copied: false,
  };
};

const settle = async (ms = 0): Promise<void> => {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
};
async function until<T>(what: string, find: () => T | null | undefined | false): Promise<T> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const found = find();
    if (found) {
      return found;
    }
    await settle(10);
  }
  throw new Error(`not shown: ${what}`);
}
const one = (selector: string): HTMLElement => {
  const node = document.querySelector<HTMLElement>(selector);
  if (!node) {
    throw new Error(`nothing matches ${selector}`);
  }
  return node;
};
const text = (node: Element): string => (node.textContent ?? "").replace(/\s+/g, " ").trim();
const button = (name: string | RegExp, scope = "body"): HTMLButtonElement => {
  const found = [...document.querySelectorAll<HTMLButtonElement>(`${scope} button`)].find((node) =>
    [text(node), node.getAttribute("aria-label") ?? ""].some((value) =>
      typeof name === "string" ? value === name : name.test(value),
    ),
  );
  if (!found) {
    throw new Error(`no button ${String(name)}`);
  }
  return found;
};
const click = async (node: HTMLElement): Promise<void> => {
  await act(async () => node.click());
};
const key = async (name: string, options: KeyboardEventInit = {}, target: Element = document.body): Promise<void> => {
  await act(async () => {
    target.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true, ...options }));
  });
};
const slide = async (label: string, value: number, scope = "body"): Promise<void> => {
  const input = [...document.querySelectorAll<HTMLLabelElement>(`${scope} .tm-sld-c`)]
    .find((node) => text(node).startsWith(label))
    ?.querySelector("input");
  if (!input || input.disabled) {
    throw new Error(`no slider ${label}`);
  }
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, String(value));
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
};
const row = (slot: string): HTMLElement => one(`.tm-au-row[data-audio-slot="${slot}"]`);
const callsTo = (command: string): Record<string, unknown>[] =>
  engine.calls.filter((call) => call.command === command).map(({ args }) => args);
const lastRecipe = (): AudioRecipe => callsTo("audio_analyze").pop()?.recipe as AudioRecipe;
const lastPlayed = (): AudioPlayRequest => engine.played[engine.played.length - 1] as AudioPlayRequest;

/** Opens a sound and waits for its numbers. */
const open = async (slot: string): Promise<void> => {
  await click(row(slot));
  await measured();
};
/** Waits until what is on screen is what the engine last measured. */
const measured = async (): Promise<void> => {
  await settle(80);
  await until("the sound", () => document.querySelector("[data-audio-play]:not(:disabled)"));
};
const choose = async (slot: string, file: string): Promise<void> => {
  engine.picked = file;
  await click(row(slot));
  await click(button("Choose file…"));
  await measured();
};
const drop = (drag: AudioFileDrag): Promise<void> => act(async () => engine.drag?.(drag));
/** Drags over the waveform, from one share of its width to another. */
const drag = async (from: number, to: number): Promise<void> => {
  const stage = one(".tm-au-stage");
  const point = (type: string, x: number): void => {
    stage.dispatchEvent(new MouseEvent(type, { bubbles: true, clientX: x * 1000, button: 0 }));
  };
  await act(async () => {
    point("pointerdown", from);
    point("pointermove", to);
    point("pointerup", to);
  });
};

/** The app, which keeps the session while another tool is on screen. */
function Screen({ elsewhere = false }: { elsewhere?: boolean }) {
  session = useAudioSession();
  return (
    <ToolPackBackupContext.Provider
      value={{ tool: "audio", settings: DEFAULT_APP_SETTINGS_VIEW, disabled: false, onChange: () => undefined }}
    >
      {elsewhere ? null : <AudioToolPanel session={session} pickFolder={pickFolder} settingsSaved={settingsSaved} />}
      <AudioLeavePrompt session={session} />
    </ToolPackBackupContext.Provider>
  );
}

beforeEach(async () => {
  await initAppI18n("en");
  pack = {
    packDir: DIR,
    gameFolder: "",
    replacements: [
      sound("menuLoop", "menuLoop.mp3"),
      sound("explode_11", "explode_11.ogg"),
      sound("quitSound_01", "QuitSound_01.ogg", {
        caseDiffers: true,
        formatDiffers: true,
        header: { format: "mp3", rate: 44100, channels: 2, seconds: 0.4 },
      }),
    ],
    unused: [
      { ...sound("shop", "shop.wav"), reason: "wrongExtension" },
      { ...sound("", "sounds/click.ogg"), slot: null, reason: "unknownName" },
    ],
    incomplete: false,
  };
  Object.assign(engine, { calls: [], played: [], position: null, picked: null, mobile: false, progress: null, drag: null });
  engine.commands = {
    list_installed_packs: () => [{ id: "demo", folderName: "Demo", path: DIR, metadata: null }],
    library_pack_of_folder: () => DIR,
    audio_scan_pack: () => pack,
    audio_measure_file: () => ({ lufs: -9.5, truePeak: -1, seconds: 10 }),
    audio_analyze: (args) => analyze(args as { recipe: AudioRecipe }),
    audio_waveform: ({ start, end }) => ({
      frames: FRAMES,
      rate: 44100,
      channels: 2,
      start,
      end: end === null ? FRAMES : Math.min(Number(end), FRAMES),
      peaks: [-500, 500],
    }),
  };
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe(): void {}
      disconnect(): void {}
    },
  );
  HTMLCanvasElement.prototype.getContext = () => null;
  Element.prototype.scrollIntoView = () => undefined;
  // An event that a test makes has no pointer that could be captured.
  Element.prototype.setPointerCapture = () => undefined;
  Element.prototype.getBoundingClientRect = () => ({ left: 0, width: 1000, top: 0, height: 100 }) as DOMRect;
  settingsSaved.mockClear();
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  await act(async () => root.render(<Screen />));
  await act(async () => session.dispatch({ type: "folder", packDir: DIR }));
  await until("the sounds", () => document.querySelector(".tm-au-row"));
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe("the sounds of a pack", () => {
  it("are all listed, with what the pack has for them", async () => {
    expect(document.querySelectorAll(".tm-au-row[data-audio-slot]")).toHaveLength(63);
    expect(row("menuLoop").dataset.audioState).toBe("inPack");
    expect(row("shop").dataset.audioState).toBe("game");
    await until("the loudness", () => text(row("menuLoop")).includes("−9.5 LUFS"));
    expect(text(row("menuLoop"))).toBe("Main menu musicIn the packmenuLoop.mp3MP3 · 0:10.00 · −9.5 LUFS");
    expect(row("menuLoop").querySelector("svg")).toBeNull();
    expect(row("quitSound_01").querySelector("svg")?.getAttribute("aria-label")).toBe(
      "The game may not play this file",
    );
    await click(button("In the pack 3"));
    expect(document.querySelectorAll(".tm-au-row[data-audio-slot]")).toHaveLength(3);
  });

  it("do not hide the files that the game ignores, and can take them", async () => {
    const others = [...document.querySelectorAll("[data-audio-other]")].map(text);
    expect(others[0]).toContain("The game looks for this sound with another file ending");
    expect(others[1]).toContain("sounds/click.ogg");
    await click(button("Use for “Shop music”"));
    await measured();
    expect(callsTo("audio_analyze").pop()).toMatchObject({ path: `${DIR}/shop.wav`, slot: "shop" });
  });

  it("tells a phone nothing about dropping files", async () => {
    expect(document.body.textContent).toContain("You can also drop files");
    engine.mobile = true;
    await act(async () => root.render(<Screen key="phone" />));
    await act(async () => session.dispatch({ type: "folder", packDir: DIR }));
    await until("the sounds", () => document.querySelector(".tm-au-row"));
    expect(document.body.textContent).not.toContain("You can also drop files");
    await choose("shop", "/storage/song.m4a");
    expect(row("shop").dataset.audioState).toBe("added");
  });
});

describe("a file for a sound", () => {
  it("is leveled and compared with the original, and nothing is written", async () => {
    await choose("endStart_02", "/music/win.wav");
    expect(callsTo("audio_analyze").pop()).toEqual({
      path: "/music/win.wav",
      slot: "endStart_02",
      recipe: { edits: [], normalize: { enabled: true, targetLufs: -14, peakLimit: -1 } },
    });
    expect(text(one('[data-audio-reading="original"]'))).toBe("Original−20.0 LUFS−4.0 dBTP0:10.00WAV");
    expect(text(one('[data-audio-reading="result"]'))).toBe("Result−17.0 LUFS−1.0 dBTP0:10.00OGG");
    expect(text(one("[data-audio-outcome]"))).toBe("The sound is changed by +3.0 dB.");
    expect(text(one("[data-audio-peak-limited]"))).toContain("3.0 dB");
    expect(row("endStart_02").dataset.audioState).toBe("added");
    expect(text(one(".tm-au-foot"))).toContain("1 change is not in the pack yet");
    expect(callsTo("audio_write")).toEqual([]);
  });

  it("can keep its loudness, or have levels of its own", async () => {
    await choose("shop", "/music/shop.flac");
    await slide("Loudness", -18, '[data-testid="audio-editor"]');
    await measured();
    expect(lastRecipe().normalize).toEqual({ enabled: true, targetLufs: -18, peakLimit: -1 });
    expect(document.querySelector("[data-audio-peak-limited]")).toBeNull();
    await click(one(".tm-au-normalize input[role=switch]"));
    await measured();
    expect(lastRecipe().normalize.enabled).toBe(false);
    expect(text(one("[data-audio-outcome]"))).toBe("The loudness stays as it is.");
    expect(text(one('[data-audio-reading="result"]'))).toContain("−20.0 LUFS");
  });

  it("goes to the sound it is dropped on", async () => {
    document.elementFromPoint = () => row("shop").firstElementChild;
    await drop({ type: "over", x: 5, y: 5 });
    expect(row("shop").className).toContain("is-drop");
    await drop({ type: "drop", x: 5, y: 5, paths: ["/music/whatever.wav"] });
    expect(row("shop").className).not.toContain("is-drop");
    expect(row("shop").dataset.audioState).toBe("added");
  });

  it("finds its sound by name when several are dropped, and says which did not", async () => {
    document.elementFromPoint = () => null;
    await drop({ type: "drop", x: 5, y: 5, paths: ["/m/MENULOOP.wav", "/m/explode_11.mp3", "/m/other.wav"] });
    expect(row("menuLoop").dataset.audioState).toBe("replaced");
    expect(row("explode_11").dataset.audioState).toBe("replaced");
    expect(text(one('.tm-au > [role="alert"]'))).toContain("other.wav");
    expect(text(one('.tm-au > [role="alert"]'))).not.toContain("MENULOOP");
  });

  it("says why it cannot be used", async () => {
    engine.commands.audio_analyze = () => {
      throw "invalid operation: `notes.txt` cannot be used: it is not an MP3, OGG, WAV, FLAC or M4A file";
    };
    engine.picked = "/music/notes.txt";
    await click(row("shop"));
    await click(button("Choose file…"));
    const alert = await until("the error", () => document.querySelector('[data-testid="audio-editor"] [role="alert"]'));
    expect(text(alert)).toContain("“notes.txt” cannot be used");
  });
});

describe("the preview", () => {
  it("plays what will be written, or the original, and stops", async () => {
    await choose("shop", "/music/shop.wav");
    await click(button("Trim silence"));
    await measured();
    await click(one("[data-audio-play]"));
    expect(one("[data-audio-play]").dataset.audioPlay).toBe("playing");
    expect(lastPlayed()).toMatchObject({ rate: 44100, channels: 2, start: 0, end: FRAMES, from: 0, loop: false });
    engine.commands.audio_pcm = () => new ArrayBuffer(4);
    await lastPlayed().read({ start: 0, end: 1 });
    expect(callsTo("audio_pcm").pop()).toMatchObject({ edits: [{ type: "trimSilence", threshold: -50 }], gainDb: 3 });

    engine.position = 44_100;
    await click(button("Stop"));
    expect(one("[data-audio-play]").dataset.audioPlay).toBe("stopped");
    expect(one(".tm-au-stage").getAttribute("aria-valuenow")).toBe("44100");

    await click(button("Original"));
    await click(one("[data-audio-play]"));
    await lastPlayed().read({ start: 0, end: 1 });
    expect(callsTo("audio_pcm").pop()).toMatchObject({ edits: [], gainDb: 0 });
  });

  it("plays the selection, and repeats it on request", async () => {
    await open("menuLoop");
    await drag(0.5, 0.25);
    await click(button("Loop"));
    await click(button("Play selection"));
    expect(lastPlayed()).toMatchObject({ start: 110_250, end: 220_500, from: 110_250, loop: true });
    await act(async () => lastPlayed().onEnd(new Error("no device")));
    expect(text(one('[data-testid="audio-editor"] [role="alert"]'))).toContain("no device");
  });

  it("starts where the waveform is clicked, with the space bar too", async () => {
    await open("menuLoop");
    await drag(0.5, 0.5);
    await key(" ");
    expect(lastPlayed()).toMatchObject({ start: 0, end: FRAMES, from: 220_500 });
    // The button has the key itself: it must not play twice.
    engine.played = [];
    await key(" ", {}, one("[data-audio-play]"));
    expect(engine.played).toEqual([]);
  });
});

describe("the editor", () => {
  it("keeps or deletes the selection", async () => {
    await open("menuLoop");
    expect(button("Keep selection").disabled).toBe(true);
    await drag(0.25, 0.75);
    await click(button("Keep selection"));
    await measured();
    expect(lastRecipe().edits).toEqual([{ type: "trim", start: 110_250, end: 330_750 }]);
    expect(text(one('[data-audio-reading="result"]'))).toContain("0:05.00");
    await drag(0, 0.5);
    await key("Delete");
    await measured();
    expect(lastRecipe().edits[1]).toEqual({ type: "cut", start: 0, end: 110_250 });
    expect(row("menuLoop").dataset.audioState).toBe("changed");
  });

  it("fades with the chosen length, or over the selection", async () => {
    await open("menuLoop");
    await slide("Fade length", 2);
    await click(button("Fade in"));
    await measured();
    await click(button("Fade out"));
    await measured();
    await drag(0.5, 0.6);
    await click(button("Fade out"));
    await measured();
    expect(lastRecipe().edits).toEqual([
      { type: "fadeIn", start: 0, end: 88_200 },
      { type: "fadeOut", start: FRAMES - 88_200, end: FRAMES },
      { type: "fadeOut", start: 220_500, end: 264_600 },
    ]);
  });

  it("changes the volume of all of it or of the selection, and trims silence", async () => {
    await open("menuLoop");
    expect(button("Apply").disabled).toBe(true);
    await slide("Volume", -6);
    await click(button("Apply"));
    await measured();
    await drag(0, 0.5);
    await slide("Volume", 3);
    await click(button("Apply"));
    await measured();
    await slide("Silence", -40);
    await click(button("Trim silence"));
    await measured();
    expect(lastRecipe().edits).toEqual([
      { type: "gain", start: 0, end: FRAMES, db: -6 },
      { type: "gain", start: 0, end: 220_500, db: 3 },
      { type: "trimSilence", threshold: -40 },
    ]);
  });

  it("goes back with Ctrl+Z and forward with Ctrl+Y", async () => {
    await open("menuLoop");
    await click(button("Fade in"));
    await measured();
    await key("z", { ctrlKey: true });
    await measured();
    expect(lastRecipe().edits).toEqual([]);
    expect(row("menuLoop").dataset.audioState).toBe("inPack");
    await key("y", { ctrlKey: true });
    await measured();
    expect(lastRecipe().edits).toHaveLength(1);
  });

  it("zooms the picture, and asks the engine only for the part that is shown", async () => {
    await open("menuLoop");
    expect(document.querySelector(".tm-au-overview")).toBeNull();
    await click(button("Zoom in"));
    await settle(20);
    expect(callsTo("audio_waveform")).toContainEqual(expect.objectContaining({ start: 110_250, end: 330_750 }));
    expect(document.querySelector(".tm-au-overview")).not.toBeNull();
    await drag(0.5, 1);
    await click(button("Zoom to the selection"));
    await settle(20);
    expect(callsTo("audio_waveform")).toContainEqual(expect.objectContaining({ start: 220_500, end: 330_750 }));
  });

  it("asks for nothing that a phone with 32 bits cannot count", async () => {
    await open("menuLoop");
    await settle(20);
    await click(button("Zoom in"));
    await drag(0.5, 1);
    await click(button("Delete selection"));
    await measured();
    await click(one("[data-audio-play]"));
    await lastPlayed().read({ start: 0, end: 88_200 });
    const numbers = (value: unknown): number[] =>
      typeof value === "number" ? [value] : value && typeof value === "object" ? Object.values(value).flatMap(numbers) : [];
    for (const command of ["audio_waveform", "audio_analyze", "audio_pcm"]) {
      const sent = numbers(callsTo(command));
      expect(sent.length, command).toBeGreaterThan(0);
      expect(Math.max(...sent), command).toBeLessThanOrEqual(0xffff_ffff);
    }
    // The whole sound has no end to send.
    expect(callsTo("audio_waveform")[0]).toMatchObject({ start: 0, end: null });
  });

  it("does not edit the original", async () => {
    await open("menuLoop");
    await click(button("Original"));
    await drag(0.2, 0.4);
    for (const name of ["Keep selection", "Delete selection", "Fade in", "Fade out", "Trim silence"]) {
      expect(button(name).disabled, name).toBe(true);
    }
    await key("Delete");
    expect(session.changes).toBe(0);
  });
});

describe("all sounds", () => {
  it("are brought to one loudness, and back", async () => {
    await slide("Loudness", -16, '[data-testid="audio-batch"]');
    await click(button("Normalize 3 sounds"));
    expect(session.changes).toBe(3);
    await open("menuLoop");
    expect(lastRecipe().normalize).toEqual({ enabled: true, targetLufs: -16, peakLimit: -1 });
    await click(one("[data-audio-all]"));
    await click(button("Turn off for all"));
    // The one with the wrong name and format is still repaired.
    expect(session.changes).toBe(1);
  });
});

describe("writing into the pack", () => {
  it("shows every change first, waits for the backup choice, and reports", async () => {
    await choose("shop", "/music/shop.wav");
    await click(row("explode_11"));
    await click(button("Remove from the pack"));
    await click(row("quitSound_01"));
    await click(button("Fix the file"));
    await click(one('[data-audio-write="open"]'));
    const changes = [...document.querySelectorAll<HTMLElement>("[data-audio-change]")];
    expect(changes.map((node) => [node.dataset.audioChange, node.dataset.audioKind])).toEqual([
      ["shop", "added"],
      ["explode_11", "removed"],
      ["quitSound_01", "changed"],
    ]);
    expect(text(changes[0])).toContain("shop.wav · −14.0 LUFS");
    expect(text(changes[1])).toContain("The game plays its own sound again");
    expect(text(changes[2])).toContain("MP3 → OGG · instead of QuitSound_01.ogg");
    await until("the backup choice", () => document.querySelector('[role="radiogroup"][aria-label="Back up the pack first"]'));

    let save = (): void => undefined;
    settingsSaved.mockImplementationOnce(() => new Promise((resolve) => (save = () => resolve(undefined))));
    let finish = (_: unknown): void => undefined;
    engine.commands.audio_write = () => new Promise((resolve) => (finish = resolve));
    await click(one('[data-audio-write="start"]'));
    expect(callsTo("audio_write")).toEqual([]);
    await act(async () => save());
    await settle();
    const { request } = callsTo("audio_write")[0] as { request: AudioWriteRequest };
    expect(request.packDir).toBe(DIR);
    expect(request.changes.map(({ slot, action }) => [slot, action.type])).toEqual([
      ["shop", "replace"],
      ["explode_11", "remove"],
      ["quitSound_01", "replace"],
    ]);

    await act(async () =>
      engine.progress?.({ payload: { stage: "preparing", done: 1, total: 3, slot: "quitSound_01" } }),
    );
    expect(one('[role="progressbar"]').getAttribute("aria-valuenow")).toBe("1");
    expect(document.body.textContent).toContain("Converting: Leave a level");
    await click(button("Cancel"));
    expect(callsTo("audio_cancel_write")).toHaveLength(1);

    await act(async () =>
      finish({
        backedUp: true,
        pack: { ...pack, replacements: [sound("shop", "shop.mp3")] },
        sounds: [
          { slot: "shop", outcome: "written", loudness: { lufs: -14.1, truePeak: -1.2 }, peakLimited: false },
          { slot: "explode_11", outcome: "removed", loudness: null, peakLimited: false },
        ],
      }),
    );
    await settle();
    expect(text(one('[data-audio-outcome="written"]'))).toContain("−14.1 LUFS · −1.2 dBTP");
    expect(document.body.textContent).toContain("The pack was backed up first");
    expect(session.changes).toBe(0);
    expect(row("shop").dataset.audioState).toBe("inPack");
    expect(row("explode_11").dataset.audioState).toBe("game");
  });

  it("keeps the changes when it fails", async () => {
    await choose("shop", "/music/shop.wav");
    await click(one('[data-audio-write="open"]'));
    engine.commands.audio_write = () => {
      throw "invalid operation: `shop.mp3` was changed in the pack since it was listed here. Read the pack again";
    };
    await click(one('[data-audio-write="start"]'));
    await until("the error", () => document.querySelector(".tm-mm-dialog [role=alert]"));
    expect(text(one(".tm-mm-dialog [role=alert]"))).toContain("“shop.mp3”");
    expect(session.changes).toBe(1);
    // Keys and files are for the window that is open.
    await key("z", { ctrlKey: true });
    await drop({ type: "drop", x: 1, y: 1, paths: ["/m/explode_11.wav"] });
    expect(session.changes).toBe(1);
  });
});

describe("a file that another program changes", () => {
  /** The pack is as another program left it, with its own menu music. */
  const changeOutside = (): void => {
    pack = {
      ...pack,
      replacements: pack.replacements.map((file) => (file.slot === "menuLoop" ? { ...file, modifiedMs: 6 } : file)),
    };
  };
  const readAgain = async (): Promise<void> => {
    await click(button("Read the pack folder again"));
    await settle();
  };
  const conflict = '[data-audio-conflict="menuLoop"]';
  const seen = (): (number | undefined)[] =>
    callsTo("audio_write").map((args) => (args.request as AudioWriteRequest).changes[0].seen?.modifiedMs);

  it("is not overwritten by a change that was made before, which can be dropped", async () => {
    await open("menuLoop");
    await click(button("Fade in"));
    await measured();
    expect(document.querySelector(conflict)).toBeNull();
    changeOutside();
    await readAgain();
    expect(text(one(conflict))).toContain("“menuLoop.mp3” changed in the pack after you changed it here");
    expect(row("menuLoop").querySelector("svg")?.getAttribute("aria-label")).toContain("“menuLoop.mp3”");

    await settle(80);
    const pictures = callsTo("audio_waveform").length;
    await click(button("Drop changes", conflict));
    await measured();
    expect(document.querySelector(conflict)).toBeNull();
    expect(session.changes).toBe(0);
    // The editor shows the new file, and a new change is one for that file.
    await until("the picture of the new file", () => callsTo("audio_waveform").length > pictures);
    await click(button("Fade out"));
    await measured();
    await click(one('[data-audio-write="open"]'));
    engine.commands.audio_write = () => ({ backedUp: false, pack, sounds: [] });
    await click(one('[data-audio-write="start"]'));
    await settle();
    expect(seen()).toEqual([6]);
  });

  it("shows the new file also where nothing was changed here", async () => {
    await open("menuLoop");
    await settle(80);
    const pictures = callsTo("audio_waveform").length;
    await readAgain();
    await settle(80);
    expect(callsTo("audio_waveform")).toHaveLength(pictures);
    changeOutside();
    await readAgain();
    await measured();
    await until("the picture of the new file", () => callsTo("audio_waveform").length > pictures);
    expect(document.querySelector(conflict)).toBeNull();
  });

  it("is found when the tool opens again", async () => {
    await open("menuLoop");
    await click(button("Fade in"));
    await act(async () => root.render(<Screen elsewhere />));
    changeOutside();
    await act(async () => root.render(<Screen />));
    await until("the conflict", () => document.querySelector(conflict));
    expect(session.changes).toBe(1);
  });

  it("is dropped in the write window when the engine finds it there", async () => {
    await choose("shop", "/music/shop.wav");
    await open("menuLoop");
    await click(button("Fade in"));
    await measured();
    await click(one('[data-audio-write="open"]'));
    changeOutside();
    engine.commands.audio_write = () => {
      throw "io error: `menuLoop.mp3` was changed in the pack since it was listed here. Read the pack again";
    };
    await click(one('[data-audio-write="start"]'));
    await until("the conflict", () => document.querySelector(`.tm-mm-dialog ${conflict}`));
    expect(seen()).toEqual([5]);
    expect(text(one(".tm-mm-dialog [role=alert]"))).toContain("Nothing was written");
    const start = (): HTMLButtonElement => one('[data-audio-write="start"]') as HTMLButtonElement;
    expect(start().disabled).toBe(true);

    await click(button("Drop changes", `.tm-mm-dialog ${conflict}`));
    expect([...document.querySelectorAll<HTMLElement>("[data-audio-change]")].map((node) => node.dataset.audioChange)).toEqual(["shop"]);
    expect(start().disabled).toBe(false);
  });
});

describe("another pack", () => {
  const typeFolder = async (value: string): Promise<void> => {
    const input = one(".tm-au-pack input") as HTMLInputElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await settle(550);
  };

  it("is opened at once when nothing would be lost", async () => {
    await typeFolder("/gd/packs/Other");
    expect(callsTo("audio_scan_pack").pop()).toEqual({ packDir: "/gd/packs/Other" });
  });

  it("asks before changes that are not written are lost", async () => {
    await choose("shop", "/music/shop.wav");
    await typeFolder("/gd/packs/Other");
    expect(text(one('[data-dialog="audio-unsaved"], .tm-mm-dialog'))).toContain("1 sound");
    await click(button("Cancel"));
    await settle();
    expect(session.changes).toBe(1);
    expect((one(".tm-au-pack input") as HTMLInputElement).value).toBe(DIR);
    await typeFolder("/gd/packs/Other");
    await click(one('[data-unsaved="discard"]'));
    await settle();
    expect(session.state.packDir).toBe("/gd/packs/Other");
    expect(session.changes).toBe(0);
  });
});
