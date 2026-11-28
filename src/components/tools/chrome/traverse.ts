/**
 * PC Traverse page transition timing (SPEC §7.1, port of the mock's `wipe()`).
 * The overlay covers the screen first; the destination swaps in only at
 * WIPE_SWAP_MS, after full cover, and the overlay is gone at WIPE_END_MS.
 * Reduced motion cuts instantly with no overlay.
 */
export const WIPE_SWAP_MS = 240;
export const WIPE_END_MS = 500;

/** Loading percent shown on the overlay badge for a moment of the 500 ms beat (mock progressFromMs). */
export function progressFromMs(ms: number, duration = WIPE_END_MS): number {
  const u = Math.max(0, Math.min(1, (ms / duration - 0.08) / 0.34));
  return u * 100;
}

/** Zero-padded three-digit percent for the badge ("000" … "100"). */
export function formatTraversePercent(percent: number): string {
  const pct = Math.max(0, Math.min(100, Math.round(percent)));
  return String(pct).padStart(3, "0");
}

type Timers = {
  setTimeout: (fn: () => void, ms: number) => unknown;
  clearTimeout: (handle: unknown) => void;
};

export type TraverseScheduler = {
  /**
   * Begin a wipe. `swap` runs once at WIPE_SWAP_MS (or immediately when reduced),
   * `onEnd` once at WIPE_END_MS. Starting a new wipe cancels a pending one; if the
   * pending swap had not run yet it is dropped in favour of the new destination.
   */
  start: (options: { reduced: boolean; swap: () => void; onStart?: () => void; onEnd?: () => void }) => void;
  cancel: () => void;
  isActive: () => boolean;
};

export function createTraverseScheduler(timers: Timers): TraverseScheduler {
  let swapHandle: unknown = null;
  let endHandle: unknown = null;
  let active = false;

  const clear = () => {
    if (swapHandle !== null) {
      timers.clearTimeout(swapHandle);
      swapHandle = null;
    }
    if (endHandle !== null) {
      timers.clearTimeout(endHandle);
      endHandle = null;
    }
  };

  return {
    start({ reduced, swap, onStart, onEnd }) {
      clear();
      if (reduced) {
        active = false;
        swap();
        onEnd?.();
        return;
      }
      active = true;
      onStart?.();
      swapHandle = timers.setTimeout(() => {
        swapHandle = null;
        swap();
      }, WIPE_SWAP_MS);
      endHandle = timers.setTimeout(() => {
        endHandle = null;
        active = false;
        onEnd?.();
      }, WIPE_END_MS);
    },
    cancel() {
      clear();
      active = false;
    },
    isActive: () => active,
  };
}
