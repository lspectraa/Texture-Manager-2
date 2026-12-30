import { useEffect, useReducer } from "react";
import {
  MASS_FX_STORAGE_KEY,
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
 * and saves every change, so the style is still there after the app is closed. Icon FX keeps its
 * style the same way, under a `storageKey` of its own.
 */
export function useMassFxHistory(
  storageKey: string = MASS_FX_STORAGE_KEY,
): [MassFxHistory, (action: MassFxHistoryAction) => void] {
  const [history, dispatch] = useReducer(massFxHistoryReducer, undefined, () =>
    initialMassFxHistory(loadStoredMassFxOptions(browserStorage(), storageKey)),
  );
  useEffect(() => {
    storeMassFxOptions(browserStorage(), history.present, storageKey);
  }, [history.present, storageKey]);
  return [history, dispatch];
}
