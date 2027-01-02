import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  audioMeasureKey,
  type AudioAnalysis,
  type AudioEdit,
  type AudioPack,
  type AudioRange,
  type AudioRecipe,
  type AudioWaveform,
} from "../../../domain/audio";
import type { AudioSession } from "../../../hooks/useAudioSession";
import { AudioPlayer, type AudioPlayRequest } from "../../../services/audioPlayer";
import { analyzeAudio, getAudioWaveform, measureAudioFile } from "../../../services/tauriAudio";

/** How long a slider rests before the sound is measured again. */
const SETTLE_MS = 60;

type Loaded<T> = { value: T | null; error: unknown };

/**
 * Loads a value again when `key` changes. While the next one is on its way the last one stays, as
 * long as `keep` is the same: it is of the same sound.
 */
function useLoaded<T>(key: string | null, keep: string | null, load: () => Promise<T>, delay: number): Loaded<T> & { current: boolean } {
  const [loaded, setLoaded] = useState<(Loaded<T> & { key: string; keep: string | null }) | null>(null);
  const loadNow = useRef(load);
  loadNow.current = load;
  useEffect(() => {
    if (key === null) {
      return;
    }
    let stale = false;
    const timer = window.setTimeout(() => {
      loadNow
        .current()
        .then(
          (value) => ({ value, error: null }),
          (error: unknown) => ({ value: null, error }),
        )
        .then((result) => {
          if (!stale) {
            setLoaded({ ...result, key, keep });
          }
        });
    }, delay);
    return () => {
      stale = true;
      window.clearTimeout(timer);
    };
  }, [key, keep, delay]);
  const shown = key !== null && loaded?.keep === keep ? loaded : null;
  return { value: shown?.value ?? null, error: shown?.error ?? null, current: shown?.key === key && key !== null };
}

/** What the engine measures in a sound before and after its changes. */
export function useAudioAnalysis(
  slot: string,
  sound: { source: string; recipe: AudioRecipe } | null,
): { analysis: AudioAnalysis | null; error: unknown; current: boolean } {
  const key = sound ? JSON.stringify([slot, sound]) : null;
  const { value, error, current } = useLoaded(
    key,
    sound?.source ?? null,
    () => analyzeAudio(sound?.source ?? "", slot, sound?.recipe as AudioRecipe),
    SETTLE_MS,
  );
  return { analysis: value, error, current };
}

/** The picture of a range. `range` is `null` for the whole sound. */
export function useAudioWaveform(
  source: string,
  edits: readonly AudioEdit[],
  range: AudioRange | null,
  columns: number,
): AudioWaveform | null {
  const wanted = range ?? { start: 0, end: Number.MAX_SAFE_INTEGER };
  const { value } = useLoaded(
    columns > 0 ? JSON.stringify([source, edits, wanted, columns]) : null,
    source,
    () => getAudioWaveform(source, edits, wanted, columns),
    0,
  );
  return value;
}

/** Measures the sounds of the pack one after the other, while the tool is open. */
export function useMeasuredPack(pack: AudioPack | null, session: Pick<AudioSession, "measured" | "setMeasured">): void {
  const { measured, setMeasured } = session;
  const next = pack?.replacements.find((sound) => sound.header !== null && !(audioMeasureKey(sound) in measured));
  const key = next ? audioMeasureKey(next) : null;
  const path = next?.path ?? "";
  useEffect(() => {
    if (key === null) {
      return;
    }
    let gone = false;
    measureAudioFile(path)
      .catch(() => "failed" as const)
      .then((result) => {
        if (!gone) {
          setMeasured(key, result);
        }
      });
    return () => {
      gone = true;
    };
  }, [key, path, setMeasured]);
}

export type AudioPlayback = {
  playing: boolean;
  /** The error that stopped the sound. */
  error: unknown;
  play: (request: Omit<AudioPlayRequest, "onEnd">) => void;
  stop: () => void;
  /** The sample that is heard now. */
  position: () => number | null;
};

/** One player for the screen. It stops when the screen is left. */
export function useAudioPlayback(): AudioPlayback {
  const player = useMemo(() => new AudioPlayer(), []);
  const [playing, setPlaying] = useState(false);
  const [error, setError] = useState<unknown>(null);
  useEffect(() => () => player.stop(), [player]);
  const play = useCallback<AudioPlayback["play"]>(
    (request) => {
      setError(null);
      setPlaying(true);
      player.play({
        ...request,
        onEnd: (reason) => {
          setPlaying(false);
          setError(reason ?? null);
        },
      });
    },
    [player],
  );
  const stop = useCallback(() => {
    player.stop();
    setPlaying(false);
  }, [player]);
  const position = useCallback(() => player.position(), [player]);
  return useMemo(() => ({ playing, error, play, stop, position }), [playing, error, play, stop, position]);
}
