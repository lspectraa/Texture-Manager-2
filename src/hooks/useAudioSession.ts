import { useCallback, useReducer, useRef, useState, type Dispatch } from "react";
import {
  audioReducer,
  changedAudioSlots,
  EMPTY_AUDIO_STATE,
  type AudioAction,
  type AudioMeasured,
  type AudioState,
} from "../domain/audio";

export type AudioSession = {
  state: AudioState;
  dispatch: Dispatch<AudioAction>;
  /** The loudness of the pack's files, by `audioMeasureKey`. */
  measured: Readonly<Record<string, AudioMeasured | "failed">>;
  setMeasured: (key: string, measured: AudioMeasured | "failed") => void;
  /** How many changes are not written yet. */
  changes: number;
  /** Asks before the changes are lost. Answers `true` at once when there are none. */
  confirmLeave: () => Promise<boolean>;
  /** The question is on screen. */
  asking: boolean;
  answer: (goOn: boolean) => void;
};

/**
 * The changes of the Audio tool, kept by the app and not by its screen, as those of Font Maker
 * are: going to another tool and back loses neither them nor the steps to undo. Another pack, and
 * the window closing, would lose them and ask first.
 */
export function useAudioSession(): AudioSession {
  const [state, dispatch] = useReducer(audioReducer, EMPTY_AUDIO_STATE);
  const [measured, setAllMeasured] = useState<AudioSession["measured"]>({});
  const [asking, setAsking] = useState(false);
  const waiting = useRef<((goOn: boolean) => void) | null>(null);
  const changes = changedAudioSlots(state).length;
  const changesNow = useRef(changes);
  changesNow.current = changes;

  const setMeasured = useCallback<AudioSession["setMeasured"]>((key, value) => {
    setAllMeasured((current) => ({ ...current, [key]: value }));
  }, []);

  const answer = useCallback((goOn: boolean): void => {
    const settle = waiting.current;
    waiting.current = null;
    setAsking(false);
    settle?.(goOn);
  }, []);

  const confirmLeave = useCallback((): Promise<boolean> => {
    if (changesNow.current === 0) {
      return Promise.resolve(true);
    }
    // Asked again, by a second click on the window's X: only the last question is answered.
    waiting.current?.(false);
    return new Promise((resolve) => {
      waiting.current = resolve;
      setAsking(true);
    });
  }, []);

  return { state, dispatch, measured, setMeasured, changes, confirmLeave, asking, answer };
}
