import { useReducer, useState, type Dispatch } from "react";
import {
  EMPTY_FONT_MAKER_HISTORY,
  FONT_MAKER_MAIN_SLOTS,
  fontMakerHistoryReducer,
  type FontMakerHistory,
  type FontMakerHistoryAction,
  type FontMakerInfo,
  type FontMakerQuality,
  type FontMakerView,
} from "../domain/fontMaker";

/** What of Font Maker outlives its screen, and what would be lost with the app. */
export type FontMakerSession = {
  /** The open session with its undo and redo steps, and the config file it is saved in. */
  history: FontMakerHistory;
  dispatch: Dispatch<FontMakerHistoryAction>;
  /** The fonts of the computer and the game's slots. Read once: it takes a moment. */
  info: FontMakerInfo | null;
  setInfo: (info: FontMakerInfo) => void;
  /** The font being edited. */
  slot: string;
  setSlot: (slot: string) => void;
  view: FontMakerView;
  setView: (view: FontMakerView) => void;
  /** The quality the stage shows. A run always writes all three. */
  quality: FontMakerQuality;
  setQuality: (quality: FontMakerQuality) => void;
};

/**
 * The fonts being made, kept by the app and not by Font Maker's screen, as the menu of Menu Maker
 * is: going to another tool and back loses neither the changes nor the steps to undo. What would
 * lose them asks first, see `useFontMakerLeaveGuard`.
 */
export function useFontMakerSession(): FontMakerSession {
  const [history, dispatch] = useReducer(fontMakerHistoryReducer, EMPTY_FONT_MAKER_HISTORY);
  const [info, setInfo] = useState<FontMakerInfo | null>(null);
  const [slot, setSlot] = useState(FONT_MAKER_MAIN_SLOTS[0]);
  const [view, setView] = useState<FontMakerView>("sample");
  const [quality, setQuality] = useState<FontMakerQuality>("uhd");
  return { history, dispatch, info, setInfo, slot, setSlot, view, setView, quality, setQuality };
}
