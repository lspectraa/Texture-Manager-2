/**
 * Runs the jobs it is given one at a time. A job that is asked for while another runs waits for
 * it, and a newer one takes its place, so of the jobs that wait only the last is ever run.
 *
 * `onBusy(true)` is called once a single job has run for `busyAfterMs`, and `onBusy(false)` when
 * no job runs or waits any more. A row of quick jobs is never busy.
 *
 * After every job the queue waits for `rest()` before it starts another. A queue that feeds the
 * screen rests until the page has painted, so the result of one job is seen before the work for
 * the next begins and the page keeps frames for everything else.
 *
 * ADR (tm2-022): the previews of Mass FX and Icon FX waited 200 ms after every change before they
 * asked the engine, so no picture was faster than that and none came while a slider was dragged.
 * Asking at once with never more than one question out shows the first picture sooner and keeps
 * the pictures coming during a drag, and the engine is still never asked faster than it answers.
 */
export type LatestOnly = {
  /** Runs `job` now, or after the job that runs unless a newer one is asked for first. */
  ask: (job: () => Promise<void>) => void;
  /** Forgets the job that waits. The one that runs is not stopped. */
  drop: () => void;
};

export function latestOnly(
  busyAfterMs: number,
  onBusy: (busy: boolean) => void,
  rest: () => Promise<void> = () => Promise.resolve(),
): LatestOnly {
  let running = false;
  let waiting: (() => Promise<void>) | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let busy = false;

  const setBusy = (next: boolean): void => {
    if (busy !== next) {
      busy = next;
      onBusy(next);
    }
  };

  const run = (job: () => Promise<void>): void => {
    running = true;
    timer = setTimeout(() => setBusy(true), busyAfterMs);
    const next = (): void => {
      running = false;
      const job = waiting;
      waiting = null;
      if (job) {
        run(job);
      } else {
        setBusy(false);
      }
    };
    const done = (): void => {
      clearTimeout(timer);
      // A job asked for during the rest waits like one asked for during the job.
      rest().then(next, next);
    };
    // A job says itself what went wrong. One that throws must still not hold up the next.
    new Promise<void>((resolve) => resolve(job())).then(done, done);
  };

  return {
    ask(job) {
      if (running) {
        waiting = job;
      } else {
        run(job);
      }
    },
    drop() {
      waiting = null;
    },
  };
}
