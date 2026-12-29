import { useCallback, useEffect, useRef, useState } from "react";
import type { AppToolId } from "../config/toolNavigation";
import {
  collapseMobileHistoryToTool,
  consumeSuppressNextMobilePopState,
  discardMobileHistoryToRoot,
  mobileHistoryDepth,
  noteMobileHistoryPop,
  popMobileHistory,
  pushMobileHistory,
} from "../utils/mobileHistory";

export type MobileShellPage = "home" | "settings" | "about" | AppToolId;

/**
 * Mobile shell navigation. Hardware Back only syncs React to the entry the
 * browser already landed on. Home and Escape discard every entry above the
 * document root instead of replaceState on whatever happens to be on top.
 */
export function useMobileShellHistory(mobileShell: boolean, onHome?: () => void) {
  const [selectedTool, setSelectedTool] = useState<MobileShellPage>("home");
  const [mobileSideOpen, setMobileSideOpen] = useState(false);
  const mobileSideOpenRef = useRef(mobileSideOpen);
  mobileSideOpenRef.current = mobileSideOpen;
  const selectedToolRef = useRef(selectedTool);
  selectedToolRef.current = selectedTool;
  const onHomeRef = useRef(onHome);
  onHomeRef.current = onHome;

  const openMobileSideRail = useCallback((): void => {
    if (!mobileSideOpenRef.current) {
      pushMobileHistory("drawer");
    }
    setMobileSideOpen(true);
  }, []);

  const closeMobileSideRail = useCallback((): void => {
    if (!mobileSideOpenRef.current) {
      return;
    }
    setMobileSideOpen(false);
    popMobileHistory();
  }, []);

  const goHome = useCallback((): void => {
    discardMobileHistoryToRoot();
    setSelectedTool("home");
    setMobileSideOpen(false);
    onHomeRef.current?.();
  }, []);

  const navigate = useCallback(
    (tool: MobileShellPage): void => {
      if (!mobileShell) {
        setSelectedTool(tool);
        return;
      }
      if (tool === "home") {
        goHome();
        return;
      }
      setSelectedTool(tool);
      if (mobileSideOpenRef.current) {
        setMobileSideOpen(false);
      }
      if (mobileHistoryDepth() === 0) {
        pushMobileHistory("tool");
      } else if (mobileHistoryDepth() === 1) {
        const state = window.history.state;
        const base = state && typeof state === "object" ? state : {};
        window.history.replaceState({ ...base, tm: "tool" }, "");
      } else {
        collapseMobileHistoryToTool();
      }
    },
    [goHome, mobileShell],
  );

  useEffect(() => {
    if (!mobileShell) {
      return;
    }
    const onPopState = (event: PopStateEvent): void => {
      if (consumeSuppressNextMobilePopState(event)) {
        return;
      }
      noteMobileHistoryPop(event);
      if (mobileSideOpenRef.current) {
        setMobileSideOpen(false);
        return;
      }
      // Still above Home: a sheet or view inside the tool was popped and closes itself.
      if (mobileHistoryDepth() > 0) {
        return;
      }
      if (selectedToolRef.current !== "home") {
        setSelectedTool("home");
      }
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [mobileShell]);

  // Escape on a tool page returns Home. Sheets and text fields handle Escape
  // first (capture phase / defaultPrevented) and only pop their own entry.
  useEffect(() => {
    if (!mobileShell || selectedTool === "home") {
      return;
    }
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== "Escape" || event.defaultPrevented) {
        return;
      }
      const target = event.target;
      if (
        target instanceof Element &&
        target.closest("input, textarea, select, [contenteditable='true']")
      ) {
        return;
      }
      goHome();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [goHome, mobileShell, selectedTool]);

  return {
    selectedTool,
    mobileSideOpen,
    openMobileSideRail,
    closeMobileSideRail,
    goHome,
    navigate,
  };
}
