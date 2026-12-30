import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { latestOnly } from "./latestOnly";

/** A job that ends when the test says so. */
function held(log: string[], name: string): { job: () => Promise<void>; end: () => void } {
  let end = (): void => undefined;
  const job = (): Promise<void> => {
    log.push(name);
    return new Promise<void>((resolve) => {
      end = resolve;
    });
  };
  return { job, end: () => end() };
}

const settle = (): Promise<void> => vi.advanceTimersByTimeAsync(0).then(() => undefined);

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("latestOnly", () => {
  it("runs a job at once when none runs", () => {
    const started: string[] = [];
    latestOnly(200, () => undefined).ask(held(started, "a").job);
    expect(started).toEqual(["a"]);
  });

  it("runs one job at a time, and of those that wait only the last", async () => {
    const started: string[] = [];
    const queue = latestOnly(200, () => undefined);
    const [a, b, c, d] = ["a", "b", "c", "d"].map((name) => held(started, name));
    queue.ask(a.job);
    queue.ask(b.job);
    queue.ask(c.job);
    expect(started).toEqual(["a"]);

    a.end();
    await settle();
    expect(started).toEqual(["a", "c"]);
    queue.ask(d.job);
    expect(started).toEqual(["a", "c"]);

    c.end();
    await settle();
    expect(started).toEqual(["a", "c", "d"]);
    d.end();
    await settle();
    expect(started).toEqual(["a", "c", "d"]);
  });

  it("forgets the job that waits when it is dropped, and lets the running one end", async () => {
    const started: string[] = [];
    const queue = latestOnly(200, () => undefined);
    const [a, b, c] = ["a", "b", "c"].map((name) => held(started, name));
    queue.ask(a.job);
    queue.ask(b.job);
    queue.drop();
    a.end();
    await settle();
    expect(started).toEqual(["a"]);

    queue.ask(c.job);
    expect(started).toEqual(["a", "c"]);
  });

  it("goes on with the next job when one throws", async () => {
    const started: string[] = [];
    const queue = latestOnly(200, () => undefined);
    queue.ask(() => Promise.reject(new Error("no")));
    queue.ask(() => {
      throw new Error("not even a promise");
    });
    await settle();
    queue.ask(held(started, "after").job);
    await settle();
    expect(started).toEqual(["after"]);
  });

  it("rests after every job before it starts the next", async () => {
    const started: string[] = [];
    let rested = (): void => undefined;
    const rest = (): Promise<void> =>
      new Promise((resolve) => {
        rested = resolve;
      });
    const queue = latestOnly(200, () => undefined, rest);
    const [a, b, c] = ["a", "b", "c"].map((name) => held(started, name));
    queue.ask(a.job);
    queue.ask(b.job);
    a.end();
    await settle();
    expect(started).toEqual(["a"]);
    // A job asked for during the rest waits like one asked for during a job.
    queue.ask(c.job);
    expect(started).toEqual(["a"]);
    rested();
    await settle();
    expect(started).toEqual(["a", "c"]);

    // With nothing waiting, the rest is still taken before a new job starts.
    c.end();
    await settle();
    queue.ask(b.job);
    expect(started).toEqual(["a", "c"]);
    rested();
    await settle();
    expect(started).toEqual(["a", "c", "b"]);
  });

  it("is busy only once a single job takes long, and until nothing is left to run", async () => {
    const busy: boolean[] = [];
    const queue = latestOnly(200, (next) => busy.push(next));
    const [a, b, c] = ["a", "b", "c"].map((name) => held([], name));

    // Quick jobs in a row, however long the row.
    queue.ask(a.job);
    await vi.advanceTimersByTimeAsync(150);
    queue.ask(b.job);
    a.end();
    await vi.advanceTimersByTimeAsync(150);
    expect(busy).toEqual([]);

    // The second job is slow. The third is quick, and the queue stays busy until it has ended.
    await vi.advanceTimersByTimeAsync(50);
    expect(busy).toEqual([true]);
    queue.ask(c.job);
    b.end();
    await settle();
    expect(busy).toEqual([true]);
    c.end();
    await settle();
    expect(busy).toEqual([true, false]);
  });
});
