/**
 * The Audio tool's engine (tm2-035), one function per Tauri command of
 * `src-tauri/src/audio_commands.rs`.
 *
 * ADR-003: the Audio tool is an interactive editor with dedicated invokes, not a batch operation.
 * See docs/adrs/003-batch-vs-dedicated-invokes.md
 *
 * A call fails with an `Error` that has the engine's message, without the prefix of its kind.
 */
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import {
  AUDIO_FILE_EXTENSIONS,
  type AudioAnalysis,
  type AudioEdit,
  type AudioMeasured,
  type AudioPack,
  type AudioRange,
  type AudioRecipe,
  type AudioWaveform,
  type AudioWriteProgress,
  type AudioWriteReport,
  type AudioWriteRequest,
} from "../domain/audio";
import { invokeErrorMessage } from "../utils/invokeErrorMessage";
import { isMobileShell, isTauriRuntime } from "../utils/platform";
import { pickUserFile } from "./tauriPicker";

/** The event a write sends before each step. */
export const AUDIO_PROGRESS_EVENT = "audio-progress";

const ask = async <T>(command: string, args?: Record<string, unknown>): Promise<T> => {
  try {
    return await invoke<T>(command, args);
  } catch (err) {
    throw new Error(invokeErrorMessage(err, String(err)));
  }
};

/** The sounds of a pack folder: those the game uses and those it does not. */
export const scanAudioPack = (packDir: string) => ask<AudioPack>("audio_scan_pack", { packDir });

/** The loudness of one file of the pack. */
export const measureAudioFile = (path: string) => ask<AudioMeasured>("audio_measure_file", { path });

/** The loudness of a sound before and after `recipe`, and how long it is now. */
export const analyzeAudio = (path: string, slot: string, recipe: AudioRecipe) =>
  ask<AudioAnalysis>("audio_analyze", { path, slot, recipe });

/**
 * The picture of a part of the sound: the lowest and highest sample in each of `columns`. `null` is
 * the whole sound, whose length is not known before the first answer.
 */
export const getAudioWaveform = (path: string, edits: readonly AudioEdit[], range: AudioRange | null, columns: number) =>
  ask<AudioWaveform>("audio_waveform", { path, edits, ...(range ?? { start: 0, end: null }), columns });

/**
 * Part of the sound as interleaved 16-bit samples, `gainDb` louder.
 *
 * The bytes come as a buffer, or as a list of numbers from 0 to 255 where the webview blocks
 * Tauri's own protocol. Read as samples, that list would be noise.
 */
export const getAudioPcm = async (
  path: string,
  edits: readonly AudioEdit[],
  gainDb: number,
  range: AudioRange,
): Promise<Int16Array> => {
  const bytes = await ask<ArrayBuffer | number[]>("audio_pcm", { path, edits, gainDb, ...range });
  return new Int16Array(Array.isArray(bytes) ? new Uint8Array(bytes).buffer : bytes);
};

/** Writes the changes into the pack: all of them, or none when one fails. */
export const writeAudio = async (
  request: AudioWriteRequest,
  onProgress: (progress: AudioWriteProgress) => void,
): Promise<AudioWriteReport> => {
  const unlisten = await listen<AudioWriteProgress>(AUDIO_PROGRESS_EVENT, (event) => onProgress(event.payload));
  try {
    return await ask<AudioWriteReport>("audio_write", { request });
  } finally {
    unlisten();
  }
};

/** Stops a write that has not changed the pack yet. */
export const cancelAudioWrite = () => ask<null>("audio_cancel_write");

/** Frees the decoded sound. The engine reads the file again when it is needed. */
export const releaseAudio = () => ask<null>("audio_release");

export const pickAudioFile = (title: string, filterName: string): Promise<string | null> =>
  pickUserFile({ title, filterName, extensions: AUDIO_FILE_EXTENSIONS });

export type AudioFileDrag =
  /** Files are over the window, at this place of the page. */
  | { type: "over"; x: number; y: number }
  | { type: "leave" }
  | { type: "drop"; x: number; y: number; paths: string[] };

/** Files that are dragged into the window. On a phone there are none. Returns a function that stops. */
export function onAudioFileDrag(handler: (drag: AudioFileDrag) => void): () => void {
  if (!isTauriRuntime() || isMobileShell()) {
    return () => undefined;
  }
  let stopped = false;
  let unlisten: (() => void) | undefined;
  getCurrentWebview()
    .onDragDropEvent(({ payload }) => {
      if (stopped) {
        return;
      }
      if (payload.type === "leave") {
        handler({ type: "leave" });
        return;
      }
      // The window counts in the pixels of the screen, the page in its own.
      const at = payload.position.toLogical(window.devicePixelRatio || 1);
      if (payload.type === "drop") {
        handler({ type: "drop", x: at.x, y: at.y, paths: payload.paths });
      } else {
        handler({ type: "over", x: at.x, y: at.y });
      }
    })
    .then((stop) => {
      if (stopped) {
        stop();
      } else {
        unlisten = stop;
      }
    })
    .catch(() => undefined);
  return () => {
    stopped = true;
    unlisten?.();
  };
}
