/**
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AudioPlayer, type AudioPlayRequest } from "./audioPlayer";

const RATE = 1000;

/** An audio clock that the test moves, and a list of what was scheduled on it. */
class FakeContext {
  static opened: FakeContext[] = [];
  currentTime = 0;
  closed = false;
  destination = {};
  scheduled: { at: number; frames: number; stopped: boolean; end: () => void }[] = [];
  sampleRate: number;

  constructor(options?: { sampleRate?: number }) {
    this.sampleRate = options?.sampleRate ?? 48_000;
    FakeContext.opened.push(this);
  }
  private refuse = (_: Error): void => undefined;
  /** As in a browser that is not ready yet: it fails when the context is closed first. */
  resume = (): Promise<void> => new Promise((_, reject) => (this.refuse = reject));
  close = async (): Promise<void> => {
    this.closed = true;
    this.refuse(new Error("the context is closed"));
  };
  createBuffer(channels: number, frames: number) {
    const data = Array.from({ length: channels }, () => new Float32Array(frames));
    return { frames, getChannelData: (channel: number) => data[channel] };
  }
  createBufferSource() {
    const { scheduled } = this;
    const source = {
      buffer: null as { frames: number } | null,
      onended: null as (() => void) | null,
      connect: () => undefined,
      stop: () => {
        entry.stopped = true;
      },
      start: (at: number) => {
        entry.at = at;
        entry.frames = source.buffer?.frames ?? 0;
        scheduled.push(entry);
      },
    };
    const entry = { at: 0, frames: 0, stopped: false, end: () => source.onended?.() };
    return source;
  }
}

const settle = (): Promise<unknown> => vi.advanceTimersByTimeAsync(0);
const context = (): FakeContext => FakeContext.opened[FakeContext.opened.length - 1];

function request(more: Partial<AudioPlayRequest> = {}): AudioPlayRequest & { reads: [number, number][] } {
  const reads: [number, number][] = [];
  return {
    reads,
    read: async ({ start, end }) => {
      reads.push([start, end]);
      return new Int16Array((end - start) * 2);
    },
    rate: RATE,
    channels: 2,
    start: 0,
    end: 5000,
    from: 0,
    loop: false,
    onEnd: vi.fn(),
    ...more,
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  FakeContext.opened = [];
  vi.stubGlobal("AudioContext", FakeContext);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("AudioPlayer", () => {
  it("plays piece after piece without a gap, and says when it is over", async () => {
    const player = new AudioPlayer();
    const sound = request({ from: 500 });
    player.play(sound);
    expect(player.position()).toBe(500);
    await settle();
    expect(context().sampleRate).toBe(RATE);
    // Four seconds are ready; the rest follows when some of them were heard.
    expect(sound.reads).toHaveLength(2);
    context().currentTime = 0.5;
    await vi.advanceTimersByTimeAsync(300);
    expect(sound.reads).toEqual([
      [500, 2500],
      [2500, 4500],
      [4500, 5000],
    ]);
    const [first, ...rest] = context().scheduled;
    expect(rest.map(({ at }) => at - first.at)).toEqual([2, 4].map((at) => expect.closeTo(at, 9)));

    context().currentTime = first.at + 1;
    expect(player.position()).toBeCloseTo(1500);
    context().currentTime = first.at + 60;
    expect(player.position()).toBe(5000);

    context().scheduled[0].end();
    expect(sound.onEnd).not.toHaveBeenCalled();
    context().scheduled[2].end();
    expect(sound.onEnd).toHaveBeenCalledExactlyOnceWith(undefined);
    expect(player.position()).toBeNull();
    expect(context().closed).toBe(true);
  });

  it("asks for the rest of a long sound only when it is needed", async () => {
    const player = new AudioPlayer();
    const sound = request({ end: 60_000 });
    player.play(sound);
    await settle();
    await vi.advanceTimersByTimeAsync(3000);
    expect(sound.reads).toHaveLength(2);
    context().currentTime = 1;
    await vi.advanceTimersByTimeAsync(300);
    expect(sound.reads).toHaveLength(3);
  });

  it("repeats a selection from its start, and reads a short one once", async () => {
    const player = new AudioPlayer();
    const sound = request({ start: 1000, end: 2000, from: 1400, loop: true });
    player.play(sound);
    await settle();
    expect(sound.reads).toEqual([
      [1400, 2000],
      [1000, 2000],
    ]);
    const { scheduled } = context();
    expect(scheduled.slice(0, 3).map(({ at }) => at - scheduled[0].at)).toEqual(
      [0, 0.6, 1.6].map((at) => expect.closeTo(at, 9)),
    );
    context().currentTime = scheduled[0].at + 0.7;
    expect(player.position()).toBeCloseTo(1100);
    scheduled.forEach((piece) => piece.end());
    expect(sound.onEnd).not.toHaveBeenCalled();
    player.stop();
  });

  it("has a position in a part without a sample, and does not repeat it", async () => {
    const player = new AudioPlayer();
    const sound = request({ start: 1000, end: 1000, from: 1000, loop: true, read: async () => new Int16Array(8) });
    player.play(sound);
    await settle();
    const { scheduled } = context();
    expect(scheduled).toHaveLength(1);
    context().currentTime = scheduled[0].at + 0.5;
    expect(player.position()).toBe(1000);
    scheduled[0].end();
    expect(sound.onEnd).toHaveBeenCalledOnce();
  });

  it("stops at once and says nothing about it", async () => {
    const player = new AudioPlayer();
    const sound = request();
    player.play(sound);
    await settle();
    player.stop();
    expect(context().scheduled.every(({ stopped }) => stopped)).toBe(true);
    expect(context().closed).toBe(true);
    expect(player.position()).toBeNull();
    expect(sound.onEnd).not.toHaveBeenCalled();
  });

  it("drops a piece that arrives after another sound was started", async () => {
    const player = new AudioPlayer();
    let arrive = (_: Int16Array): void => undefined;
    const slow = request({ read: () => new Promise((resolve) => (arrive = resolve)) });
    player.play(slow);
    await settle();
    const old = context();
    player.play(request());
    arrive(new Int16Array(4000));
    await settle();
    expect(old.scheduled).toEqual([]);
    expect(slow.onEnd).not.toHaveBeenCalled();
    expect(context().scheduled.length).toBeGreaterThan(0);
  });

  it("hands on the error that stopped it", async () => {
    const player = new AudioPlayer();
    const problem = new Error("gone");
    const sound = request({ read: () => Promise.reject(problem) });
    player.play(sound);
    await settle();
    expect(sound.onEnd).toHaveBeenCalledExactlyOnceWith(problem);
    expect(player.position()).toBeNull();
  });
});
