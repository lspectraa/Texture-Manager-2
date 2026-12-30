import { useLayoutEffect, type RefObject } from "react";

/** Room left between the icon and the edges of the part of the stage that stays in view. */
const FIT_MARGIN_PX = 10;

type Box = { left: number; top: number; right: number; bottom: number };

/** How the stage has to move and shrink for `icon` to sit in the middle of `view`. */
export function fitIntoView(icon: Box, view: Box): { x: number; y: number; scale: number } {
  const room = (from: number, to: number): number => Math.max(1, to - from - 2 * FIT_MARGIN_PX);
  const scale = Math.min(
    1,
    room(view.left, view.right) / Math.max(1, icon.right - icon.left),
    room(view.top, view.bottom) / Math.max(1, icon.bottom - icon.top),
  );
  return {
    x: (view.left + view.right - icon.left - icon.right) / 2,
    y: (view.top + view.bottom - icon.top - icon.bottom) / 2,
    scale,
  };
}

type UseStageFitAboveSheetArgs = {
  /** Something inside the open sheet, or `null` while no sheet covers the stage. */
  sheetContent: HTMLElement | null;
  scrollPortRef: RefObject<HTMLElement | null>;
  /** The element that holds the whole stage. It gets the transform. */
  stageRef: RefObject<HTMLElement | null>;
  /** Changes whenever the icon on the stage does. */
  revision: unknown;
};

/**
 * Keeps the icon in view while an Android sheet covers the lower part of the stage: the stage is
 * moved, and made smaller when it has to be, until the sheet closes. Zoom and scroll stay as the
 * user left them.
 */
export function useStageFitAboveSheet({
  sheetContent,
  scrollPortRef,
  stageRef,
  revision,
}: UseStageFitAboveSheetArgs): void {
  useLayoutEffect(() => {
    const stage = stageRef.current;
    const sheet = sheetContent?.closest<HTMLElement>("[role='dialog']");
    const port = scrollPortRef.current?.getBoundingClientRect();
    if (!stage || !sheet || !port) {
      return;
    }
    const boxes = [...stage.querySelectorAll(".tm-icon-editor-layer")]
      .map((layer) => layer.getBoundingClientRect())
      .filter((box) => box.width > 0 && box.height > 0);
    // Not the position of the sheet, which still slides in.
    const sheetTop = window.innerHeight - sheet.offsetHeight;
    if (boxes.length === 0 || sheetTop <= port.top) {
      return;
    }
    const icon = {
      left: Math.min(...boxes.map((box) => box.left)),
      top: Math.min(...boxes.map((box) => box.top)),
      right: Math.max(...boxes.map((box) => box.right)),
      bottom: Math.max(...boxes.map((box) => box.bottom)),
    };
    const view = { ...port.toJSON(), bottom: Math.min(port.bottom, sheetTop) } as Box;
    const { x, y, scale } = fitIntoView(icon, view);
    const origin = stage.getBoundingClientRect();
    stage.style.transformOrigin = `${(icon.left + icon.right) / 2 - origin.left}px ${(icon.top + icon.bottom) / 2 - origin.top}px`;
    stage.style.transform = `translate(${x}px, ${y}px) scale(${scale})`;
    return () => {
      stage.style.transform = "";
      stage.style.transformOrigin = "";
    };
  }, [revision, scrollPortRef, sheetContent, stageRef]);
}
