import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { MenuMakerProject } from "../domain/menuMaker";
import { menuMakerHasUnsavedChanges } from "../domain/menuMakerScopes";
import { saveOpenMenuMakerProject } from "../services/menuMakerLastProject";
import { tauriWindowClose, type WindowClose } from "../services/tauriWindowControls";
import type { MenuMakerDraft, MenuMakerSession } from "./useMenuMakerSession";

/** What the prompt is about: the changes that are lost when the user goes on without saving. */
export type MenuMakerUnsaved = {
  /** The names of what has unsaved changes: the menu, a picture of the library, or both. */
  names: string[];
  /** Why they cannot be saved as they are, in the user's language. */
  problem: string | null;
};

export type MenuMakerLeaveGuard = {
  /**
   * Asks what happens to unsaved changes, and answers whether to go on. Answers `true` at once
   * when there are none. `keepsMenu`: what follows leaves only Menu Maker's screen, which the open
   * menu outlives.
   */
  confirmLeave: (options?: { keepsMenu?: boolean }) => Promise<boolean>;
  /** Set while the question is on screen. */
  asking: MenuMakerUnsaved | null;
  saving: boolean;
  /** Why saving failed, as the engine said it. */
  error: string | null;
  cancel: () => void;
  discard: () => void;
  save: () => void;
};

type Question = { keepsMenu: boolean; answer: (goOn: boolean) => void };

/**
 * Unsaved work of other tools that the app keeps while their screens are closed (Font Maker's
 * session, Audio's changes). The window is held open for it too, and it is asked about after Menu
 * Maker's own.
 */
export type OtherUnsavedWork = {
  unsaved: boolean;
  /** Asks what happens to the work, and answers whether to go on. */
  confirmLeave: () => Promise<boolean>;
};

/**
 * Asks before the app is left with unsaved changes of Menu Maker: when the window is closed from
 * any tool, when an update restarts the app, and when the page is loaded again.
 */
export function useMenuMakerLeaveGuard(
  session: MenuMakerSession,
  /** The window. `null` in a browser, where there is none to hold open. */
  appWindow: WindowClose | null | undefined = undefined,
  /** Left out: only Menu Maker's own changes hold the window open, as before there was another. */
  other: OtherUnsavedWork | undefined = undefined,
): MenuMakerLeaveGuard {
  const { t } = useTranslation("tools");
  const { history, draft, dispatch, setDraft } = session;
  const menuUnsaved = menuMakerHasUnsavedChanges(history);
  const unsaved = menuUnsaved || draft !== null;
  const now = useRef({ history, draft, menuUnsaved, other });
  now.current = { history, draft, menuUnsaved, other };
  /** Something would be lost with the window: of Menu Maker, or of the other tool. */
  const holdsWindow = unsaved || other?.unsaved === true;

  const [question, setQuestion] = useState<Question | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const asked = useRef<Question | null>(null);
  const busy = useRef(false);
  /** The window is closing for good: the user has answered, and the page does not ask again. */
  const closing = useRef(false);
  /** The menu's name, or the one it goes by while the field for it is empty. */
  const nameOf = (menu: MenuMakerProject): string =>
    menu.name.trim() || history.saved?.name || t("menuMaker.projects.namePlaceholder");

  const settle = useCallback((goOn: boolean): void => {
    const open = asked.current;
    asked.current = null;
    setQuestion(null);
    setError(null);
    open?.answer(goOn);
  }, []);

  const confirmLeave = useCallback(
    ({ keepsMenu = false }: { keepsMenu?: boolean } = {}): Promise<boolean> => {
      const { draft: openDraft, menuUnsaved: openMenu } = now.current;
      if (openDraft === null && (keepsMenu || !openMenu)) {
        return Promise.resolve(true);
      }
      if (busy.current) {
        // The answer "save" is being carried out.
        return Promise.resolve(false);
      }
      // Asked again, by a second click on the window's X: the last question is the one answered.
      settle(false);
      return new Promise((answer) => {
        const next = { keepsMenu, answer };
        asked.current = next;
        setQuestion(next);
      });
    },
    [settle],
  );

  const save = async (): Promise<void> => {
    const open = asked.current;
    if (!open || busy.current) {
      return;
    }
    busy.current = true;
    setSaving(true);
    setError(null);
    let failed: string | null = null;
    const openDraft: MenuMakerDraft | null = now.current.draft;
    if (openDraft) {
      const answer = await openDraft.save();
      if (answer.ok) {
        setDraft(null);
      } else {
        failed = answer.error;
      }
    }
    const menu = now.current.history.present;
    if (failed === null && !open.keepsMenu && now.current.menuUnsaved && menu) {
      // A menu is not saved without a name, and here is no field to give it one.
      const named = menu.name.trim() ? menu : { ...menu, name: nameOf(menu) };
      const answer = await saveOpenMenuMakerProject(named);
      if (answer.ok) {
        dispatch({ type: "set", project: named });
        dispatch({ type: "saved", project: named });
      } else {
        failed = answer.error;
      }
    }
    busy.current = false;
    setSaving(false);
    if (failed === null) {
      settle(true);
    } else {
      setError(failed);
    }
  };

  // The window listens only while there is something to lose. With a listener the window waits for
  // the page before it closes, so without one it always closes, whatever the page is doing.
  useEffect(() => {
    const target = appWindow === undefined ? tauriWindowClose() : appWindow;
    if (!holdsWindow || !target) {
      return;
    }
    let gone = false;
    let unlisten: (() => void) | null = null;
    const finish = (goOn: boolean): Promise<void> | undefined => {
      closing.current = goOn;
      return goOn ? target.destroy() : undefined;
    };
    target
      .onCloseRequested(() => {
        void confirmLeave()
          .then((goOn) => {
            // Menu Maker's question first, then the other tool's, each only when it has one.
            const next = goOn ? now.current.other : undefined;
            return next ? next.confirmLeave().then(finish) : finish(goOn);
          })
          .catch((reason: unknown) => {
            closing.current = false;
            console.error("[TM2] the window could not be closed", reason);
          });
      })
      .then(
        (stop) => {
          if (gone) {
            stop();
          } else {
            unlisten = stop;
          }
        },
        (reason: unknown) => console.warn("[TM2] Menu Maker could not listen for the window closing", reason),
      );
    return () => {
      gone = true;
      unlisten?.();
    };
  }, [holdsWindow, appWindow, confirmLeave]);

  // Loading the page again (F5 in the WebView, a browser tab that is closed): the browser asks.
  useEffect(() => {
    if (!holdsWindow) {
      return;
    }
    const onBeforeUnload = (event: BeforeUnloadEvent): void => {
      if (!closing.current) {
        event.preventDefault();
      }
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [holdsWindow]);

  const names: string[] = [];
  if (question && !question.keepsMenu && menuUnsaved && history.present) {
    names.push(nameOf(history.present));
  }
  if (question && draft) {
    names.push(draft.name);
  }

  return {
    confirmLeave,
    asking: question ? { names, problem: draft?.problem ?? null } : null,
    saving,
    error,
    cancel: () => settle(false),
    discard: () => settle(true),
    save: () => void save(),
  };
}
