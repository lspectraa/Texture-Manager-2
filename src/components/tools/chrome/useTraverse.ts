import { useCallback, useEffect, useRef, useState } from "react";
import type { ChromeAccent } from "./toolChromeMeta";
import { createTraverseScheduler } from "./traverse";

export type TraverseCopy = {
  /** Destination kicker, e.g. "01  Design & Effects" or "Texture Manager 2" for Home. */
  kicker: string;
  /** Destination name, e.g. "Icon Editor" or "Home". */
  name: string;
  accent: ChromeAccent | "purple";
};

export type TraverseState = TraverseCopy & {
  /** Increments per wipe so CSS animations restart when wipes overlap. */
  run: number;
};

function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false);
}

/**
 * Drives the PC Traverse overlay (SPEC §7.1). `traverse(copy, swap)` shows the
 * title card, runs `swap` only at 240 ms once the overlay fully covers, and
 * clears at 500 ms. Reduced motion runs `swap` immediately with no overlay.
 */
export function useTraverse() {
  const schedulerRef = useRef(
    createTraverseScheduler({
      setTimeout: (fn, ms) => window.setTimeout(fn, ms),
      clearTimeout: (handle) => window.clearTimeout(handle as number),
    }),
  );
  const runRef = useRef(0);
  const [state, setState] = useState<TraverseState | null>(null);

  const traverse = useCallback((copy: TraverseCopy, swap: () => void) => {
    schedulerRef.current.start({
      reduced: prefersReducedMotion(),
      swap,
      onStart: () => {
        runRef.current += 1;
        setState({ ...copy, run: runRef.current });
      },
      onEnd: () => setState(null),
    });
  }, []);

  useEffect(() => {
    const scheduler = schedulerRef.current;
    return () => scheduler.cancel();
  }, []);

  return { wipe: state, traverse };
}
