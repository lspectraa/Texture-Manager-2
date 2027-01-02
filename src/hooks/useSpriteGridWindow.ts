import { useEffect, useRef, useState, type CSSProperties, type UIEvent } from "react";
import { isMobileShell } from "../utils/platform";

const GRID_GAP = 8;
/** PC cells (Sprite grid A) vs Android cells (mock `.spr-grid`: 3 columns, ~96px). */
const GRID_DIMS = isMobileShell()
  ? { cellWidth: 92, rowHeight: 112, viewHeight: 420 }
  : { cellWidth: 128, rowHeight: 168, viewHeight: 520 };
const CELL_WIDTH = GRID_DIMS.cellWidth;
const ROW_STRIDE = GRID_DIMS.rowHeight + GRID_GAP;
/** Extra rows above/below the viewport to prefetch thumbs. */
const OVERSCAN_ROWS = 3;
/** Rows that can be at least partly visible, whatever the scroll position inside a row. */
const VIEW_ROWS = Math.ceil(GRID_DIMS.viewHeight / ROW_STRIDE) + 1;

/** Which tiles of a scrolling sprite grid need to be in the DOM. */
export function useSpriteGridWindow(count: number) {
  const scrollerRef = useRef<HTMLDivElement>(null);
  /** First visible row. Scrolling inside a row does not need a render. */
  const [firstRow, setFirstRow] = useState(0);
  const [width, setWidth] = useState(640);

  useEffect(() => {
    const node = scrollerRef.current;
    if (!node) {
      return;
    }
    const observer = new ResizeObserver(() => {
      setWidth(node.clientWidth);
    });
    observer.observe(node);
    setWidth(node.clientWidth);
    return () => observer.disconnect();
  }, []);

  const columns = Math.max(1, Math.floor((width + GRID_GAP) / (CELL_WIDTH + GRID_GAP)));
  const rowCount = Math.ceil(count / columns);
  const startRow = Math.max(0, firstRow - OVERSCAN_ROWS);
  const endRow = Math.min(rowCount, firstRow + VIEW_ROWS + OVERSCAN_ROWS);
  const spacerStyle: CSSProperties = { height: Math.max(ROW_STRIDE, rowCount * ROW_STRIDE) };
  const windowStyle: CSSProperties = {
    transform: `translateY(${startRow * ROW_STRIDE}px)`,
    gridTemplateColumns: isMobileShell()
      ? `repeat(${columns}, minmax(0, 1fr))`
      : `repeat(${columns}, ${CELL_WIDTH}px)`,
  };

  /** Scrolls just far enough to show the whole row of a tile, and has it rendered at once. */
  const scrollToIndex = (index: number): void => {
    const node = scrollerRef.current;
    if (!node) {
      return;
    }
    const top = Math.floor(index / columns) * ROW_STRIDE;
    const bottom = top + ROW_STRIDE;
    if (top < node.scrollTop) {
      node.scrollTop = top;
    } else if (bottom > node.scrollTop + node.clientHeight) {
      node.scrollTop = bottom - node.clientHeight;
    } else {
      return;
    }
    setFirstRow(Math.max(0, Math.floor(node.scrollTop / ROW_STRIDE)));
  };

  return {
    scrollerRef,
    columns,
    /** Whole rows that fit, for Page Up and Page Down. */
    pageRows: Math.max(1, Math.floor(GRID_DIMS.viewHeight / ROW_STRIDE)),
    /** First tile of the first visible row. */
    firstVisibleIndex: firstRow * columns,
    scrollToIndex,
    onScroll: (event: UIEvent<HTMLElement>) =>
      setFirstRow(Math.max(0, Math.floor(event.currentTarget.scrollTop / ROW_STRIDE))),
    startIndex: startRow * columns,
    endIndex: Math.min(count, endRow * columns),
    spacerStyle,
    windowStyle,
  };
}
