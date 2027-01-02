/**
 * @vitest-environment jsdom
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AudioWriteProgress } from "../domain/audio";
import { AUDIO_PROGRESS_EVENT, getAudioPcm, onAudioFileDrag, scanAudioPack, writeAudio } from "./tauriAudio";

type DragEvent = { payload: { type: string; paths?: string[]; position?: unknown } };

const tauri = vi.hoisted(() => ({
  invoke: vi.fn(),
  listeners: new Map<string, (event: { payload: unknown }) => void>(),
  drag: null as ((event: { payload: unknown }) => void) | null,
  mobile: false,
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: tauri.invoke }));
vi.mock("@tauri-apps/api/event", () => ({
  listen: async (event: string, handler: (event: { payload: unknown }) => void) => {
    tauri.listeners.set(event, handler);
    return () => tauri.listeners.delete(event);
  },
}));
vi.mock("@tauri-apps/api/webview", () => ({
  getCurrentWebview: () => ({
    onDragDropEvent: async (handler: (event: { payload: unknown }) => void) => {
      tauri.drag = handler;
      return () => {
        tauri.drag = null;
      };
    },
  }),
}));
vi.mock("../utils/platform", () => ({ isTauriRuntime: () => true, isMobileShell: () => tauri.mobile }));

beforeEach(() => {
  tauri.invoke.mockReset();
  tauri.listeners.clear();
  tauri.drag = null;
  tauri.mobile = false;
});

describe("the commands", () => {
  it("fail with the engine's sentence, without the prefix of its kind", async () => {
    tauri.invoke.mockRejectedValue("invalid path: this folder does not exist");
    await expect(scanAudioPack("/nowhere")).rejects.toThrow(/^this folder does not exist$/);
  });

  it("hand out samples as 16-bit numbers", async () => {
    tauri.invoke.mockResolvedValue(new Int16Array([1, -2, 32767]).buffer);
    const edits = [{ type: "trim" as const, start: 1, end: 9 }];
    expect([...(await getAudioPcm("/a.wav", edits, -3, { start: 2, end: 5 }))]).toEqual([1, -2, 32767]);
    expect(tauri.invoke).toHaveBeenCalledWith("audio_pcm", { path: "/a.wav", edits, gainDb: -3, start: 2, end: 5 });
  });

  it("hand out the same samples when the bytes come as a list of numbers", async () => {
    const samples = new Int16Array([1, -2, 32767]);
    tauri.invoke.mockResolvedValue([...new Uint8Array(samples.buffer)]);
    expect([...(await getAudioPcm("/a.wav", [], 0, { start: 0, end: 3 }))]).toEqual([...samples]);
  });

  it("say how far a write is, and stop listening when it ends or fails", async () => {
    const step: AudioWriteProgress = { stage: "preparing", done: 0, total: 1, slot: "shop" };
    const seen: AudioWriteProgress[] = [];
    tauri.invoke.mockImplementation(async () => {
      tauri.listeners.get(AUDIO_PROGRESS_EVENT)?.({ payload: step });
      throw "operation cancelled";
    });
    await expect(writeAudio({ packDir: "/p", changes: [] }, (progress) => seen.push(progress))).rejects.toThrow(
      "operation cancelled",
    );
    expect(seen).toEqual([step]);
    expect(tauri.listeners.size).toBe(0);
  });
});

describe("files that are dragged into the window", () => {
  const position = { toLogical: (scale: number) => ({ x: 300 / scale, y: 150 / scale }) };

  it("are where the page is, on a screen with larger pixels too", async () => {
    vi.stubGlobal("devicePixelRatio", 1.5);
    const seen: unknown[] = [];
    const stop = onAudioFileDrag((drag) => seen.push(drag));
    await Promise.resolve();
    const send = (payload: DragEvent["payload"]): void => tauri.drag?.({ payload });
    send({ type: "enter", paths: ["/a.wav"], position });
    send({ type: "over", position });
    send({ type: "drop", paths: ["/a.wav"], position });
    send({ type: "leave" });
    expect(seen).toEqual([
      { type: "over", x: 200, y: 100 },
      { type: "over", x: 200, y: 100 },
      { type: "drop", x: 200, y: 100, paths: ["/a.wav"] },
      { type: "leave" },
    ]);
    stop();
    expect(tauri.drag).toBeNull();
    vi.unstubAllGlobals();
  });

  it("do not exist on a phone", async () => {
    tauri.mobile = true;
    onAudioFileDrag(() => undefined);
    await Promise.resolve();
    expect(tauri.drag).toBeNull();
  });
});
