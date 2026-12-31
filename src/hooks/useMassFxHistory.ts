import { useEffect, useReducer } from "react";
import {
  ICON_FX_STORAGE_KEY,
  MASS_FX_STORAGE_KEY,
  fitIconFxOptions,
  initialMassFxHistory,
  loadStoredMassFxOptions,
  massFxHistoryReducer,
  storeMassFxOptions,
  type MassFxHistory,
  type MassFxHistoryAction,
  type MassFxOptions,
} from "../domain/massFx";

type StyleHistory = [MassFxHistory, (action: MassFxHistoryAction) => void];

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
export function useMassFxHistory(): StyleHistory {
  const [history, dispatch] = useReducer(massFxHistoryReducer, undefined, () =>
    initialMassFxHistory(loadStoredMassFxOptions(browserStorage(), MASS_FX_STORAGE_KEY)),
  );
  useEffect(() => {
    storeMassFxOptions(browserStorage(), history.present, MASS_FX_STORAGE_KEY);
  }, [history.present]);
  return [history, dispatch];
}

/**
 * The style Icon FX was left with, kept apart from the one of Mass FX. What an earlier version
 * saved is brought to what Icon FX allows now.
 */
export const lastIconFxOptions = (): MassFxOptions =>
  fitIconFxOptions(loadStoredMassFxOptions(browserStorage(), ICON_FX_STORAGE_KEY));

/** Keeps the style of Icon FX for the next session. Its undo steps are those of the icon. */
export function useKeptIconFxOptions(options: MassFxOptions): void {
  useEffect(() => {
    storeMassFxOptions(browserStorage(), options, ICON_FX_STORAGE_KEY);
  }, [options]);
}
