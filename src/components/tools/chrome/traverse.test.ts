import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  WIPE_END_MS,
  WIPE_SWAP_MS,
  createTraverseScheduler,
  formatTraversePercent,
  progressFromMs,
} from "./traverse";

const timers = {
  setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms),
  clearTimeout: (handle: unknown) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

describe("Traverse timing (SPEC §7.1)", () => {
  it("locks the 500 ms beat with the swap at 240 ms", () => {
    expect(WIPE_SWAP_MS).toBe(240);
    expect(WIPE_END_MS).toBe(500);
  });

  it("maps elapsed ms to the badge percent like the mock's progressFromMs", () => {
    expect(progressFromMs(0)).toBe(0);
    expect(progressFromMs(40)).toBe(0);
    expect(progressFromMs(125)).toBeCloseTo(50, 5);
    expect(progressFromMs(210)).toBeCloseTo(100, 5);
    expect(progressFromMs(WIPE_SWAP_MS)).toBe(100);
    expect(formatTraversePercent(6.4)).toBe("006");
    expect(formatTraversePercent(140)).toBe("100");
  });
});

describe("createTraverseScheduler", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("swaps the destination only after the overlay covers (240 ms) and ends at 500 ms", () => {
    const scheduler = createTraverseScheduler(timers);
    const swap = vi.fn();
    const onStart = vi.fn();
    const onEnd = vi.fn();
    scheduler.start({ reduced: false, swap, onStart, onEnd });
    expect(onStart).toHaveBeenCalledTimes(1);
    expect(scheduler.isActive()).toBe(true);
    vi.advanceTimersByTime(WIPE_SWAP_MS - 1);
    expect(swap).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(swap).toHaveBeenCalledTimes(1);
    expect(onEnd).not.toHaveBeenCalled();
    vi.advanceTimersByTime(WIPE_END_MS - WIPE_SWAP_MS - 1);
    expect(onEnd).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(scheduler.isActive()).toBe(false);
  });

  it("cuts instantly with no overlay under reduced motion", () => {
    const scheduler = createTraverseScheduler(timers);
    const swap = vi.fn();
    const onStart = vi.fn();
    const onEnd = vi.fn();
    scheduler.start({ reduced: true, swap, onStart, onEnd });
    expect(swap).toHaveBeenCalledTimes(1);
    expect(onStart).not.toHaveBeenCalled();
    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(scheduler.isActive()).toBe(false);
  });

  it("drops a pending swap when a new wipe starts before cover", () => {
    const scheduler = createTraverseScheduler(timers);
    const first = vi.fn();
    const second = vi.fn();
    scheduler.start({ reduced: false, swap: first });
    vi.advanceTimersByTime(100);
    scheduler.start({ reduced: false, swap: second });
    vi.advanceTimersByTime(WIPE_SWAP_MS);
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
  });

  it("cancel clears pending timers", () => {
    const scheduler = createTraverseScheduler(timers);
    const swap = vi.fn();
    scheduler.start({ reduced: false, swap });
    scheduler.cancel();
    vi.advanceTimersByTime(WIPE_END_MS);
    expect(swap).not.toHaveBeenCalled();
    expect(scheduler.isActive()).toBe(false);
  });
});
