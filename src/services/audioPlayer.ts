/**
 * Plays a part of a sound that the engine hands out in pieces.
 *
 * The samples come from the engine and not from an `<audio>` element: what is heard has the edits
 * in it, no file has to be written for that, and it does not depend on the formats the webview
 * can play. The pieces are scheduled on the audio clock, so there is no gap between them or where
 * a loop starts again.
 */

export type AudioPlayRequest = {
  /** Gives the interleaved 16-bit samples of a range. */
  read: (range: { start: number; end: number }) => Promise<Int16Array>;
  rate: number;
  channels: number;
  /** The part that is played. */
  start: number;
  end: number;
  /** Where playing begins. Inside the part. */
  from: number;
  loop: boolean;
  /** Called once: at the end of the part, or with the error that stopped it. Not after `stop`. */
  onEnd: (error?: unknown) => void;
};

/** Pieces of this length are asked for, and this much is kept ready ahead of what is heard. */
const PIECE_SECONDS = 2;
const AHEAD_SECONDS = 4;
const REFILL_MS = 250;
/** Gives the first piece time to get ready after it was asked for. */
const LEAD_SECONDS = 0.03;

type Playing = {
  request: AudioPlayRequest;
  context: AudioContext;
  sources: Set<AudioBufferSourceNode>;
  /** When `request.from` is heard. `null` until the first piece is there. */
  startedAt: number | null;
  timer: number;
};

function openContext(rate: number): AudioContext {
  try {
    // At the rate of the sound no piece is converted, which would be heard where two meet.
    return new AudioContext({ sampleRate: rate });
  } catch {
    return new AudioContext();
  }
}

/** A part without a sample has nothing to repeat. */
const repeats = ({ loop, start, end }: AudioPlayRequest): boolean => loop && end > start;

export class AudioPlayer {
  private playing: Playing | null = null;

  /** Starts to play. What was playing stops. */
  play(request: AudioPlayRequest): void {
    this.stop();
    const playing: Playing = {
      request,
      context: openContext(request.rate),
      sources: new Set(),
      startedAt: null,
      timer: 0,
    };
    this.playing = playing;
    // Some webviews open it paused, also after a click. It fails when it is closed before it runs.
    playing.context.resume().catch(() => undefined);
    this.feed(playing).catch((error: unknown) => this.finish(playing, error));
  }

  stop(): void {
    const playing = this.playing;
    this.playing = null;
    if (playing) {
      window.clearTimeout(playing.timer);
      playing.sources.forEach((source) => {
        source.onended = null;
        source.stop();
      });
      void playing.context.close();
    }
  }

  /** The sample that is heard now. `null` when nothing plays. */
  position(): number | null {
    const playing = this.playing;
    if (!playing) {
      return null;
    }
    const { request, context, startedAt } = playing;
    if (startedAt === null) {
      return request.from;
    }
    const at = request.from + Math.max(0, context.currentTime - startedAt) * request.rate;
    if (at < request.end) {
      return at;
    }
    const length = request.end - request.start;
    return repeats(request) ? request.start + ((at - request.start) % length) : request.end;
  }

  private finish(playing: Playing, error?: unknown): void {
    if (this.playing === playing) {
      this.stop();
      playing.request.onEnd(error);
    }
  }

  private async feed(playing: Playing): Promise<void> {
    const { request, context } = playing;
    const piece = Math.round(PIECE_SECONDS * request.rate);
    const length = request.end - request.start;
    /** A short loop is read once. Each round of it is scheduled from the same buffer. */
    const kept = new Map<number, AudioBuffer>();
    let at = request.from;
    let scheduled = 0;

    while (this.playing === playing) {
      const heard = playing.startedAt === null ? 0 : (context.currentTime - playing.startedAt) * request.rate;
      if (scheduled - heard > AHEAD_SECONDS * request.rate) {
        await new Promise((next) => {
          playing.timer = window.setTimeout(next, REFILL_MS);
        });
        continue;
      }
      const end = Math.min(at + piece, request.end);
      let buffer = kept.get(at);
      if (!buffer) {
        const samples = await request.read({ start: at, end });
        if (this.playing !== playing) {
          return;
        }
        if (samples.length === 0) {
          this.finish(playing);
          return;
        }
        buffer = toBuffer(context, samples, request);
        if (repeats(request) && length <= 2 * piece) {
          kept.set(at, buffer);
        }
      }
      playing.startedAt ??= context.currentTime + LEAD_SECONDS;
      const source = context.createBufferSource();
      source.buffer = buffer;
      source.connect(context.destination);
      playing.sources.add(source);
      const last = end >= request.end && !repeats(request);
      source.onended = () => {
        playing.sources.delete(source);
        if (last) {
          this.finish(playing);
        }
      };
      // Counted from the start each time, so that roundings do not add up.
      source.start(playing.startedAt + scheduled / request.rate);
      scheduled += end - at;
      if (last) {
        return;
      }
      at = end >= request.end ? request.start : end;
    }
  }
}

function toBuffer(context: AudioContext, samples: Int16Array, { channels, rate }: AudioPlayRequest): AudioBuffer {
  const frames = Math.floor(samples.length / channels);
  const buffer = context.createBuffer(channels, frames, rate);
  for (let channel = 0; channel < channels; channel += 1) {
    const data = buffer.getChannelData(channel);
    for (let frame = 0; frame < frames; frame += 1) {
      data[frame] = samples[frame * channels + channel] / 32767;
    }
  }
  return buffer;
}
