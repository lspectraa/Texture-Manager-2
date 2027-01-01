import { useReducer, useState, type Dispatch } from "react";
import {
  EMPTY_MENU_MAKER_HISTORY,
  menuMakerHistoryReducer,
  type MenuMakerHistory,
  type MenuMakerHistoryAction,
} from "../domain/menuMakerScopes";
import type { MenuMakerAnswer } from "../services/tauriMenuMaker";

/** Changes to a picture of the library that its form holds and the library does not have yet. */
export type MenuMakerDraft = {
  name: string;
  /** Why the changes cannot be saved as they are, in the user's language. `null`: they can. */
  problem: string | null;
  save: () => Promise<MenuMakerAnswer<unknown>>;
};

/** What of Menu Maker outlives its screen, and what would be lost with the app. */
export type MenuMakerSession = {
  /** The open menu with its undo and redo steps. */
  history: MenuMakerHistory;
  dispatch: Dispatch<MenuMakerHistoryAction>;
  draft: MenuMakerDraft | null;
  setDraft: (draft: MenuMakerDraft | null) => void;
};

/**
 * The menu being made, kept by the app and not by Menu Maker's screen, as the style of Mass FX is:
 * going to another tool and back loses neither the changes nor the steps to undo. What would
 * lose them asks first, see `useMenuMakerLeaveGuard`.
 */
export function useMenuMakerSession(): MenuMakerSession {
  const [history, dispatch] = useReducer(menuMakerHistoryReducer, EMPTY_MENU_MAKER_HISTORY);
  const [draft, setDraft] = useState<MenuMakerDraft | null>(null);
  return { history, dispatch, draft, setDraft };
}
