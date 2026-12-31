import { useEffect, useMemo, useState } from "react";
import { latestOnly, type LatestOnly } from "../utils/latestOnly";

/** Done once the page has painted what was rendered last. */
const painted = (): Promise<void> =>
  new Promise((resolve) => {
    // The callback of a frame runs before the frame is painted, a timer it starts runs after.
    requestAnimationFrame(() => setTimeout(resolve, 0));
  });

/**
 * A queue that runs one job at a time and only the last of those that wait, for as long as the
 * component is there. `busy` is true while a job has been running for longer than `busyAfterMs`.
 * Between two jobs the page paints: what a job brought is seen before the next one is started.
 */
export function useLatestOnly(busyAfterMs: number): { queue: LatestOnly; busy: boolean } {
  const [busy, setBusy] = useState(false);
  const queue = useMemo(() => latestOnly(busyAfterMs, setBusy, painted), [busyAfterMs]);
  useEffect(() => () => queue.drop(), [queue]);
  return { queue, busy };
}
