export type AppTooltipPlacement = "bottom" | "right";

export type AppTooltipSide = "bottom" | "top" | "right" | "left";

export type TooltipCoords = {
  top: number;
  left: number;
  arrow: number;
  side: AppTooltipSide;
};

const VIEWPORT_PAD = 8;
const ANCHOR_GAP = 10;
const ARROW_INSET = 14;

function clamp(value: number, min: number, max: number): number {
  if (max < min) {
    return min;
  }
  return Math.min(max, Math.max(min, value));
}

function viewportBox(): { left: number; top: number; right: number; bottom: number } {
  const view = window.visualViewport;
  if (view) {
    return {
      left: view.offsetLeft,
      top: view.offsetTop,
      right: view.offsetLeft + view.width,
      bottom: view.offsetTop + view.height,
    };
  }
  return {
    left: 0,
    top: 0,
    right: window.innerWidth,
    bottom: window.innerHeight,
  };
}

export function placeAppTooltip(
  anchor: DOMRect,
  popupWidth: number,
  popupHeight: number,
  placement: AppTooltipPlacement,
): TooltipCoords {
  const view = viewportBox();
  const minLeft = view.left + VIEWPORT_PAD;
  const minTop = view.top + VIEWPORT_PAD;
  const maxLeft = view.right - VIEWPORT_PAD - popupWidth;
  const maxTop = view.bottom - VIEWPORT_PAD - popupHeight;
  const anchorCenterX = anchor.left + anchor.width / 2;
  const anchorCenterY = anchor.top + anchor.height / 2;

  if (placement === "right") {
    const fitsRight = anchor.right + ANCHOR_GAP + popupWidth <= view.right - VIEWPORT_PAD;
    const side: AppTooltipSide = fitsRight ? "right" : "left";
    const unclampedLeft =
      side === "right" ? anchor.right + ANCHOR_GAP : anchor.left - ANCHOR_GAP - popupWidth;
    const left = clamp(unclampedLeft, minLeft, Math.max(minLeft, maxLeft));
    const top = clamp(anchorCenterY - popupHeight / 2, minTop, Math.max(minTop, maxTop));
    const arrow = clamp(anchorCenterY - top, ARROW_INSET, popupHeight - ARROW_INSET);
    return { top, left, arrow, side };
  }

  const fitsBelow = anchor.bottom + ANCHOR_GAP + popupHeight <= view.bottom - VIEWPORT_PAD;
  const side: AppTooltipSide = fitsBelow ? "bottom" : "top";
  const unclampedTop =
    side === "bottom" ? anchor.bottom + ANCHOR_GAP : anchor.top - ANCHOR_GAP - popupHeight;
  const top = clamp(unclampedTop, minTop, Math.max(minTop, maxTop));
  const left = clamp(anchorCenterX - popupWidth / 2, minLeft, Math.max(minLeft, maxLeft));
  const arrow = clamp(anchorCenterX - left, ARROW_INSET, popupWidth - ARROW_INSET);
  return { top, left, arrow, side };
}
