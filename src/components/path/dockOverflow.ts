/** Scroll-edge and overflow tolerance before the dock treats a side as reachable. */
export const DOCK_OVERFLOW_EPSILON_PX = 2;

/**
 * Whether the dock tool strip needs arrow buttons.
 * `arrowBudget` is 0 while the arrows are hidden. While they are shown, pass the
 * space they occupy (widths + the flex gaps they add) so a strip that only
 * overflows because of the arrows themselves stays hidden.
 */
export function dockContentNeedsArrows(options: {
  scrollWidth: number;
  clientWidth: number;
  arrowBudget: number;
  epsilon?: number;
}): boolean {
  const epsilon = options.epsilon ?? DOCK_OVERFLOW_EPSILON_PX;
  const overflow = options.scrollWidth - options.clientWidth;
  return overflow - options.arrowBudget > epsilon;
}
