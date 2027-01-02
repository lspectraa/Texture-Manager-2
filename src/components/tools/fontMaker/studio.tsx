import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  FONT_MAKER_MAIN_SLOTS,
  addFontMakerEntry,
  applyFontMakerPreset,
  fontMakerConfigStem,
  fontMakerEntry,
  fontMakerHasUnsavedChanges,
  fontMakerMissingSlots,
  fontMakerSaveState,
  fontMakerUnsavedSlots,
  removeFontMakerEntry,
  updateFontMakerEntry,
  type FontMakerConfig,
  type FontMakerEntry,
  type FontMakerFile,
  type FontMakerFontChoice,
  type FontMakerHistory,
  type FontMakerInfo,
  type FontMakerPreset,
  type FontMakerPreviewReport,
  type FontMakerQuality,
  type FontMakerSaveState,
  type FontMakerView,
} from "../../../domain/fontMaker";
import { MASS_FX_PREVIEW_BUSY_AFTER_MS } from "../../../domain/massFx";
import type { FontMakerLeaveGuard } from "../../../hooks/useFontMakerLeaveGuard";
import type { FontMakerSession } from "../../../hooks/useFontMakerSession";
import {
  getFontMakerInfo,
  getFontMakerSlotEntry,
  newFontMakerSession,
  openFontMakerConfig,
  previewFontMakerFont,
  saveFontMakerConfig,
} from "../../../services/tauriFontMaker";
import { fontMakerErrorText } from "./messages";

/** How long the fields rest before the stage is drawn again, so that typing does not queue up. */
export const FONT_MAKER_PREVIEW_DELAY_MS = 90;

/** The window over the screen. */
export type FontMakerDialog =
  | { type: "open" }
  | { type: "saveAs" }
  | { type: "addSlot" }
  | { type: "generate" }
  /** The fonts of the computer, to choose the one of the font being edited. */
  | { type: "fonts" }
  /** A font of the opened config is not installed: what to draw the slot with instead. */
  | { type: "missing"; slot: string }
  /** The saved styles Mass FX, Icon FX and Menu Maker share, for the effects of the font being edited. */
  | { type: "styles" }
  | null;

export type FontMakerOpenOutcome = "opened" | "cancelled" | { error: string };

export type FontMakerNotice = { tone: "info" | "error"; text: string };

export type FontMakerPreviewState = {
  /** The last picture the engine drew. It can be of the font or the view that was on screen before. */
  report: FontMakerPreviewReport | null;
  /** A picture is being drawn, and it has taken long enough to say so. */
  busy: boolean;
  /** Why the font cannot be drawn, in the user's language. */
  error: string | null;
};

export type FontMakerStudio = {
  status: "loading" | "ready" | "unavailable" | "error";
  /** Why the tool could not start, in the user's language. */
  statusText: string;
  info: FontMakerInfo | null;
  history: FontMakerHistory;
  config: FontMakerConfig | null;
  /** The font being edited. */
  entry: FontMakerEntry | null;
  slot: string;
  setSlot: (slot: string) => void;
  view: FontMakerView;
  setView: (view: FontMakerView) => void;
  quality: FontMakerQuality;
  setQuality: (quality: FontMakerQuality) => void;
  /** The config file, and where the session stands with it. */
  file: FontMakerFile | null;
  saveState: FontMakerSaveState;
  unsavedSlots: string[];
  /** The slots whose font this computer does not have. */
  missingSlots: string[];
  preview: FontMakerPreviewState;
  dialog: FontMakerDialog;
  openDialog: (dialog: Exclude<FontMakerDialog, null>) => void;
  closeDialog: () => void;
  notice: FontMakerNotice | null;
  setNotice: (notice: FontMakerNotice | null) => void;
  saving: boolean;
  /**
   * Changes the font being edited. Changes with the same `key` that follow each other are one
   * step to undo: a slider that is dragged, a text that is typed.
   */
  edit: (patch: Partial<Omit<FontMakerEntry, "slot">>, key?: string) => void;
  /** Ends the step that is open. */
  settle: () => void;
  undo: () => void;
  redo: () => void;
  applyPreset: (preset: FontMakerPreset) => void;
  /** Adds a level font to the session and shows it. */
  addSlot: (slot: string) => Promise<boolean>;
  removeSlot: (slot: string) => void;
  /** Draws a slot with another font of the computer. Only its font changes. */
  replaceFont: (slot: string, font: FontMakerFontChoice) => void;
  /** A new session, after asking about unsaved changes. */
  newConfig: () => Promise<void>;
  /**
   * Opens the config at `path`, after asking about unsaved changes. Answers what came of it: the
   * user can keep the session they have, and the file can be one the engine does not read.
   */
  openConfig: (path: string) => Promise<FontMakerOpenOutcome>;
  /** Saves to the session's file, or asks for one when it has none. */
  save: () => Promise<void>;
  /** The session was written to a file it was just given. */
  savedAs: (config: FontMakerConfig, file: FontMakerFile) => void;
  /** What a new output folder is called after: the config file's name without its ending. */
  sessionName: string | null;
};

const StudioContext = createContext<FontMakerStudio | null>(null);
export const FontMakerProvider = StudioContext.Provider;

export function useFontMaker(): FontMakerStudio {
  const studio = useContext(StudioContext);
  if (!studio) {
    throw new Error("useFontMaker is used outside Font Maker's screen");
  }
  return studio;
}

/** Everything Font Maker's screen does, over the session the app keeps. */
export function useFontMakerStudio(session: FontMakerSession, guard: FontMakerLeaveGuard): FontMakerStudio {
  const { t } = useTranslation(["tools", "errors"]);
  const { history, dispatch, info, setInfo, slot, setSlot, view, setView, quality, setQuality } = session;
  const config = history.present;
  const [status, setStatus] = useState<FontMakerStudio["status"]>(info && config ? "ready" : "loading");
  const [statusText, setStatusText] = useState("");
  const [dialog, setDialog] = useState<FontMakerDialog>(null);
  const [notice, setNotice] = useState<FontMakerNotice | null>(null);
  const [saving, setSaving] = useState(false);
  const [preview, setPreview] = useState<FontMakerPreviewState>({ report: null, busy: false, error: null });
  const now = useRef({ history, info, slot });
  now.current = { history, info, slot };

  const fail = useCallback(
    (error: string): void => setNotice({ tone: "error", text: fontMakerErrorText(t, error) }),
    [t],
  );

  // Whether this screen is still there: an answer that comes after it is gone is for nobody.
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  // The fonts of the computer, then the first session. Both are kept by the app, so coming back
  // from another tool asks for neither again.
  const started = useRef(false);
  useEffect(() => {
    if (started.current || (now.current.info && now.current.history.present)) {
      return;
    }
    started.current = true;
    void (async () => {
      const known = now.current.info;
      if (!known) {
        const answer = await getFontMakerInfo();
        if (!alive.current) {
          return;
        }
        if (!answer.ok) {
          setStatus(answer.unavailable ? "unavailable" : "error");
          setStatusText(answer.unavailable ? "" : fontMakerErrorText(t, answer.error));
          return;
        }
        setInfo(answer.value);
      }
      if (!now.current.history.present) {
        const fresh = await newFontMakerSession();
        if (!alive.current) {
          return;
        }
        if (!fresh.ok) {
          setStatus(fresh.unavailable ? "unavailable" : "error");
          setStatusText(fresh.unavailable ? "" : fontMakerErrorText(t, fresh.error));
          return;
        }
        dispatch({ type: "open", config: fresh.value, file: null });
      }
      setStatus("ready");
    })();
  }, [dispatch, setInfo, t]);

  // The font being edited is one of the session: after an undo that takes a level font away, or
  // another config, the first font is shown.
  const entry = fontMakerEntry(config, slot) ?? config?.fonts[0] ?? null;
  useEffect(() => {
    if (entry && entry.slot !== slot) {
      setSlot(entry.slot);
    }
  }, [entry, slot, setSlot]);

  const families = info?.families;
  const missingSlots = useMemo(
    () => (config && families ? fontMakerMissingSlots(config, families) : []),
    [config, families],
  );
  const entryMissing = entry !== null && missingSlots.includes(entry.slot);

  // The stage: drawn again a moment after the font, the view or the quality changed. A change to
  // another font of the session leaves `entry` the same object, and the stage as it is.
  useEffect(() => {
    if (!entry || entryMissing || status !== "ready") {
      setPreview({ report: null, busy: false, error: null });
      return;
    }
    let gone = false;
    let busyTimer: number | undefined;
    const timer = window.setTimeout(() => {
      busyTimer = window.setTimeout(() => {
        if (!gone) {
          setPreview((current) => ({ ...current, busy: true }));
        }
      }, MASS_FX_PREVIEW_BUSY_AFTER_MS);
      void previewFontMakerFont({ font: entry, quality, view }, "stage").then((answer) => {
        window.clearTimeout(busyTimer);
        if (gone) {
          return;
        }
        if (answer.ok) {
          setPreview({ report: answer.value, busy: false, error: null });
        } else {
          setPreview((current) => ({
            report: current.report,
            busy: false,
            error: answer.unavailable ? t("tools:fontMaker.unavailable.title") : fontMakerErrorText(t, answer.error),
          }));
        }
      });
    }, FONT_MAKER_PREVIEW_DELAY_MS);
    return () => {
      gone = true;
      window.clearTimeout(timer);
      window.clearTimeout(busyTimer);
    };
  }, [entry, entryMissing, quality, view, status, t]);

  const edit = useCallback(
    (patch: Partial<Omit<FontMakerEntry, "slot">>, key?: string): void => {
      const { history: open, slot: current } = now.current;
      if (!open.present) {
        return;
      }
      dispatch({
        type: "set",
        config: updateFontMakerEntry(open.present, current, patch),
        key: key ? `${current}:${key}` : undefined,
      });
    },
    [dispatch],
  );
  const settle = useCallback((): void => dispatch({ type: "settle" }), [dispatch]);
  const undo = useCallback((): void => dispatch({ type: "undo" }), [dispatch]);
  const redo = useCallback((): void => dispatch({ type: "redo" }), [dispatch]);

  const applyPreset = (preset: FontMakerPreset): void => {
    if (entry) {
      const { slot: _slot, ...look } = applyFontMakerPreset(entry, preset);
      edit(look);
    }
  };

  const addSlot = async (added: string): Promise<boolean> => {
    const answer = await getFontMakerSlotEntry(added);
    const open = now.current.history.present;
    if (!answer.ok || !open) {
      if (!answer.ok) {
        fail(answer.error);
      }
      return false;
    }
    dispatch({ type: "set", config: addFontMakerEntry(open, answer.value) });
    setSlot(added);
    return true;
  };

  const removeSlot = (removed: string): void => {
    const open = now.current.history.present;
    if (open) {
      dispatch({ type: "set", config: removeFontMakerEntry(open, removed) });
    }
  };

  const replaceFont = (target: string, font: FontMakerFontChoice): void => {
    const open = now.current.history.present;
    if (open) {
      dispatch({ type: "set", config: updateFontMakerEntry(open, target, { font }) });
    }
  };

  /** Puts a session on screen and asks about the first font this computer does not have. */
  const show = (next: FontMakerConfig, file: FontMakerFile | null): void => {
    dispatch({ type: "open", config: next, file });
    setSlot(next.fonts[0]?.slot ?? FONT_MAKER_MAIN_SLOTS[0]);
    setNotice(null);
    const missing = now.current.info ? fontMakerMissingSlots(next, now.current.info.families) : [];
    setDialog(missing.length > 0 ? { type: "missing", slot: missing[0] } : null);
  };

  const newConfig = async (): Promise<void> => {
    if (!(await guard.confirmLeave("new"))) {
      return;
    }
    const fresh = await newFontMakerSession();
    if (fresh.ok) {
      show(fresh.value, null);
    } else {
      fail(fresh.error);
    }
  };

  const openConfig = async (path: string): Promise<FontMakerOpenOutcome> => {
    if (!(await guard.confirmLeave("open"))) {
      return "cancelled";
    }
    const answer = await openFontMakerConfig(path);
    if (!answer.ok) {
      return {
        error: answer.unavailable ? t("tools:fontMaker.unavailable.title") : fontMakerErrorText(t, answer.error),
      };
    }
    show(answer.value.config, { path: answer.value.path, name: answer.value.name });
    return "opened";
  };

  const savedAs = (saved: FontMakerConfig, file: FontMakerFile): void => {
    dispatch({ type: "saved", config: saved, file });
    setNotice(null);
  };

  const save = async (): Promise<void> => {
    const open = now.current.history;
    if (!open.present || saving) {
      return;
    }
    if (!open.file) {
      setDialog({ type: "saveAs" });
      return;
    }
    setSaving(true);
    const sent = open.present;
    const answer = await saveFontMakerConfig(open.file.path, sent, true);
    setSaving(false);
    if (answer.ok) {
      savedAs(sent, { path: answer.value.path, name: answer.value.name });
    } else {
      fail(answer.error);
    }
  };

  return {
    status,
    statusText,
    info,
    history,
    config,
    entry,
    slot: entry?.slot ?? slot,
    setSlot,
    view,
    setView,
    quality,
    setQuality,
    file: history.file,
    saveState: fontMakerSaveState(history),
    unsavedSlots: fontMakerHasUnsavedChanges(history) ? fontMakerUnsavedSlots(history) : [],
    missingSlots,
    preview,
    dialog,
    openDialog: setDialog,
    closeDialog: () => setDialog(null),
    notice,
    setNotice,
    saving,
    edit,
    settle,
    undo,
    redo,
    applyPreset,
    addSlot,
    removeSlot,
    replaceFont,
    newConfig,
    openConfig,
    save,
    savedAs,
    sessionName: history.file && info ? fontMakerConfigStem(history.file.name, info.configExtension) : null,
  };
}
