import { useEffect, type RefObject } from "react";

/** Keeps the sheet above the on-screen keyboard, where the keyboard covers the page. */
export function useKeyboardInset(sheetRef: RefObject<HTMLElement | null>, enabled: boolean): void {
  useEffect(() => {
    const view = window.visualViewport;
    const sheet = sheetRef.current;
    if (!enabled || !view || !sheet) {
      return undefined;
    }
    const update = (): void => {
      const covered = Math.max(0, window.innerHeight - view.height - view.offsetTop);
      sheet.style.setProperty("--cp-keyboard", `${Math.round(covered)}px`);
      if (covered > 0 && sheet.contains(document.activeElement)) {
        document.activeElement?.scrollIntoView({ block: "nearest" });
      }
    };
    update();
    view.addEventListener("resize", update);
    return () => view.removeEventListener("resize", update);
  }, [enabled, sheetRef]);
}
