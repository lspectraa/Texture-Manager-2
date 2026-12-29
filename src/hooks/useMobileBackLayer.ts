import { useCallback, useEffect, useRef } from "react";
import {
  armStrictHistoryRemount,
  claimStrictHistoryRemount,
  isDiscardingMobileHistory,
  noteMobileHistoryPop,
  popMobileHistory,
  popMobileHistoryIfTop,
  pushMobileHistory,
  strictHistoryRemountPending,
} from "../utils/mobileHistory";

/**
 * Own a shared `sheet` history entry while `active`, so Android Back calls `onBack`
 * instead of leaving the tool. Returns the close to use for buttons and gestures: it
 * drops the entry (if there is one) and then calls `onBack`.
 */
export function useMobileBackLayer(active: boolean, onBack: () => void): () => void {
  const onBackRef = useRef(onBack);
  onBackRef.current = onBack;
  const historyIdRef = useRef<number | null>(null);

  useEffect(() => {
    if (!active) {
      return undefined;
    }
    const claimed = claimStrictHistoryRemount("sheet");
    const id = claimed ?? pushMobileHistory("sheet");
    historyIdRef.current = id;

    const onPopState = (event: PopStateEvent): void => {
      if (historyIdRef.current === null) {
        return;
      }
      const landed = window.history.state as { id?: number } | null;
      // A layer pushed above this one (the report drawer) was popped.
      if (!isDiscardingMobileHistory() && landed?.id === historyIdRef.current) {
        return;
      }
      historyIdRef.current = null;
      if (isDiscardingMobileHistory()) {
        return;
      }
      event.stopImmediatePropagation();
      noteMobileHistoryPop(event);
      onBackRef.current();
    };
    window.addEventListener("popstate", onPopState, true);
    return () => {
      window.removeEventListener("popstate", onPopState, true);
      const pushedId = historyIdRef.current;
      historyIdRef.current = null;
      if (pushedId === null || isDiscardingMobileHistory()) {
        return;
      }
      armStrictHistoryRemount(pushedId);
      queueMicrotask(() => {
        if (!strictHistoryRemountPending(pushedId) || isDiscardingMobileHistory()) {
          return;
        }
        popMobileHistoryIfTop(pushedId);
      });
    };
  }, [active]);

  return useCallback((): void => {
    if (historyIdRef.current !== null) {
      historyIdRef.current = null;
      popMobileHistory();
    }
    onBackRef.current();
  }, []);
}
