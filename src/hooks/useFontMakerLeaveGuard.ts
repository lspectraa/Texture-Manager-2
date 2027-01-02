import { useCallback, useRef, useState } from "react";
import {
  fontMakerHasUnsavedChanges,
  fontMakerUnsavedSlots,
  type FontMakerConfig,
  type FontMakerFile,
} from "../domain/fontMaker";
import { saveFontMakerConfig } from "../services/tauriFontMaker";
import type { FontMakerSession } from "./useFontMakerSession";

/** What would lose the changes: a new session, another config, or the app going away. */
export type FontMakerLeaveReason = "new" | "open" | "close";

/** What the question is about. */
export type FontMakerUnsaved = {
  reason: FontMakerLeaveReason;
  /** The config file's name. `null`: the session was never saved. */
  name: string | null;
  /** The fonts that have changes. */
  slots: string[];
};

export type FontMakerLeaveGuard = {
  /** Whether the session has changes its config file does not have. */
  unsaved: boolean;
  /**
   * Asks what happens to unsaved changes, and answers whether to go on. Answers `true` at once
   * when there are none.
   */
  confirmLeave: (reason?: FontMakerLeaveReason) => Promise<boolean>;
  /** Set while the question is on screen. */
  asking: FontMakerUnsaved | null;
  /** The answer was "save" and the session has no file yet: it is asked where to save it. */
  naming: boolean;
  saving: boolean;
  /** Why saving failed, as the engine said it. */
  error: string | null;
  cancel: () => void;
  discard: () => void;
  save: () => void;
  /** The session was saved to the file it was just given: the question is answered. */
  named: (config: FontMakerConfig, file: FontMakerFile) => void;
  /** The user did not choose a file: back to the question. */
  stopNaming: () => void;
};

type Question = { reason: FontMakerLeaveReason; answer: (goOn: boolean) => void };

/**
 * Asks before a session of Font Maker with unsaved changes is lost: when a new one is started or
 * another config is opened, and when the app goes away. For the window closing and for an update
 * the app asks through Menu Maker's guard, which holds the window open: see `App.tsx`.
 */
export function useFontMakerLeaveGuard(session: FontMakerSession): FontMakerLeaveGuard {
  const { history, dispatch } = session;
  const unsaved = fontMakerHasUnsavedChanges(history);
  const now = useRef({ history, unsaved });
  now.current = { history, unsaved };

  const [question, setQuestion] = useState<Question | null>(null);
  const [naming, setNaming] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const asked = useRef<Question | null>(null);
  const busy = useRef(false);

  const settle = useCallback((goOn: boolean): void => {
    const open = asked.current;
    asked.current = null;
    setQuestion(null);
    setNaming(false);
    setError(null);
    open?.answer(goOn);
  }, []);

  const confirmLeave = useCallback(
    (reason: FontMakerLeaveReason = "close"): Promise<boolean> => {
      if (!now.current.unsaved) {
        return Promise.resolve(true);
      }
      if (busy.current) {
        // The answer "save" is being carried out.
        return Promise.resolve(false);
      }
      // Asked again, by a second click on the window's X: the last question is the one answered.
      settle(false);
      return new Promise((answer) => {
        const next = { reason, answer };
        asked.current = next;
        setQuestion(next);
      });
    },
    [settle],
  );

  const save = async (): Promise<void> => {
    const { history: open } = now.current;
    if (!asked.current || busy.current) {
      return;
    }
    const config = open.present;
    if (!config) {
      settle(true);
      return;
    }
    if (!open.file) {
      // A session that was never saved has no file to go to: the user names one first.
      setError(null);
      setNaming(true);
      return;
    }
    busy.current = true;
    setSaving(true);
    setError(null);
    const answer = await saveFontMakerConfig(open.file.path, config, true);
    busy.current = false;
    setSaving(false);
    if (answer.ok) {
      dispatch({ type: "saved", config, file: { path: answer.value.path, name: answer.value.name } });
      settle(true);
    } else {
      setError(answer.error);
    }
  };

  return {
    unsaved,
    confirmLeave,
    asking: question
      ? { reason: question.reason, name: history.file?.name ?? null, slots: fontMakerUnsavedSlots(history) }
      : null,
    naming,
    saving,
    error,
    cancel: () => settle(false),
    discard: () => settle(true),
    save: () => void save(),
    named: (config, file) => {
      dispatch({ type: "saved", config, file });
      settle(true);
    },
    stopNaming: () => setNaming(false),
  };
}
