import { useEffect, useMemo, useState } from "react";
import { latestOnly, type LatestOnly } from "../utils/latestOnly";

/**
 * A queue that runs one job at a time and only the last of those that wait, for as long as the
 * component is there. `busy` is true while a job has been running for longer than `busyAfterMs`.
 */
export function useLatestOnly(busyAfterMs: number): { queue: LatestOnly; busy: boolean } {
  const [busy, setBusy] = useState(false);
  const queue = useMemo(() => latestOnly(busyAfterMs, setBusy), [busyAfterMs]);
  useEffect(() => () => queue.drop(), [queue]);
  return { queue, busy };
}
