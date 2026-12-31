import { useLayoutEffect, type RefObject } from "react";

/** Widest the inspector gets on a computer. Mirrors `max-width` of `.tm-cp`. */
const MAX_INSPECTOR_WIDTH_PX = 440;
/** Fields of one row end at the same height, give or take a fraction of a pixel. */
const SAME_ROW_PX = 2;

/**
 * Puts the inspector on a row of its own right below the row its field is in, lined up with the
 * field. The other fields of the group stay where they are, and the rows below move down.
 */
export function useDockBelow(
  inspectorRef: RefObject<HTMLElement | null>,
  fieldRef: RefObject<HTMLElement | null> | undefined,
): void {
  useLayoutEffect(() => {
    const dock = inspectorRef.current?.parentElement;
    const field = fieldRef?.current;
    const group = dock?.parentElement;
    if (!dock || !field || !group) {
      return undefined;
    }
    const place = (): void => {
      const groupBox = group.getBoundingClientRect();
      const fieldBox = field.getBoundingClientRect();
      let rowsAbove = 0;
      let lastBottom = Number.NEGATIVE_INFINITY;
      for (const item of group.children) {
        if (item === field) {
          break;
        }
        const { bottom } = item.getBoundingClientRect();
        if (bottom <= fieldBox.top && bottom > lastBottom + SAME_ROW_PX) {
          rowsAbove += 1;
          lastBottom = bottom;
        }
      }
      const width = Math.min(MAX_INSPECTOR_WIDTH_PX, groupBox.width);
      const left = Math.min(fieldBox.left - groupBox.left, groupBox.width - width);
      dock.style.gridRow = String(rowsAbove + 2);
      dock.style.setProperty("--cp-left", `${Math.max(0, left)}px`);
    };
    place();
    if (typeof ResizeObserver === "undefined") {
      return undefined;
    }
    let width = group.clientWidth;
    const observer = new ResizeObserver(() => {
      if (group.clientWidth !== width) {
        width = group.clientWidth;
        place();
      }
    });
    observer.observe(group);
    return () => observer.disconnect();
  }, [fieldRef, inspectorRef]);
}
