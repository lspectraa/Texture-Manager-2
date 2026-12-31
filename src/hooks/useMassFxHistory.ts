import { useCallback, useEffect, useReducer } from "react";
import {
  ICON_FX_STORAGE_KEY,
  MASS_FX_STORAGE_KEY,
  defaultIconFxOptions,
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

function useStoredHistory(
  storageKey: string,
  fit: (options: MassFxOptions) => MassFxOptions,
): StyleHistory {
  const [history, dispatch] = useReducer(massFxHistoryReducer, undefined, () =>
    initialMassFxHistory(fit(loadStoredMassFxOptions(browserStorage(), storageKey))),
  );
  useEffect(() => {
    storeMassFxOptions(browserStorage(), history.present, storageKey);
  }, [history.present, storageKey]);
  return [history, dispatch];
}

const asStored = (options: MassFxOptions): MassFxOptions => options;

/**
 * The Mass FX style with its undo and redo steps. It starts from the style of the last session
 * and saves every change, so the style is still there after the app is closed.
 */
export function useMassFxHistory(): StyleHistory {
  return useStoredHistory(MASS_FX_STORAGE_KEY, asStored);
}

/**
 * The style of Icon FX, kept the same way and apart from the one of Mass FX. What an earlier
 * version saved is brought to what Icon FX allows now.
 */
export function useIconFxHistory(): StyleHistory {
  const [history, dispatch] = useStoredHistory(ICON_FX_STORAGE_KEY, fitIconFxOptions);
  const onHistory = useCallback(
    (action: MassFxHistoryAction): void =>
      dispatch(
        action.type === "reset" ? { type: "set", options: defaultIconFxOptions() } : action,
      ),
    [dispatch],
  );
  return [history, onHistory];
}
