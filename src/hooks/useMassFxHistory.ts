import { useEffect, useReducer } from "react";
import {
  initialMassFxHistory,
  loadStoredMassFxOptions,
  massFxHistoryReducer,
  storeMassFxOptions,
  type MassFxHistory,
  type MassFxHistoryAction,
} from "../domain/massFx";

function browserStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/**
 * The Mass FX style with its undo and redo steps. It starts from the style of the last session
 * and saves every change, so the style is still there after the app is closed.
 */
export function useMassFxHistory(): [MassFxHistory, (action: MassFxHistoryAction) => void] {
  const [history, dispatch] = useReducer(massFxHistoryReducer, undefined, () =>
    initialMassFxHistory(loadStoredMassFxOptions(browserStorage())),
  );
  useEffect(() => {
    storeMassFxOptions(browserStorage(), history.present);
  }, [history.present]);
  return [history, dispatch];
}
