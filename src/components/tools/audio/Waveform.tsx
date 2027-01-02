import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { useTranslation } from "react-i18next";
import {
  clampAudioRange,
  formatAudioTime,
  zoomAudioRange,
  type AudioEdit,
  type AudioRange,
  type AudioWaveform,
} from "../../../domain/audio";
import { useAudioWaveform } from "./hooks";

/** A press that moves less than this is a click. */
const DRAG_PIXELS = 4;
const MAX_COLUMNS = 2048;
const OVERVIEW_COLUMNS = 600;
const PEAK_SCALE = 1000;
const WHEEL_ZOOM = 1.25;

type WaveformProps = {
  source: string;
  edits: readonly AudioEdit[];
  /** How long the sound is, in samples per channel. */
  frames: number;
  rate: number;
  /** How much louder the sound is drawn than it is: the gain of the normalization. */
  gain: number;
  view: AudioRange;
  onView: (view: AudioRange) => void;
  selection: AudioRange | null;
  onSelection: (selection: AudioRange | null) => void;
  /** Where playing starts. */
  cursor: number;
  onCursor: (frame: number) => void;
  playing: boolean;
  /** The sample that is heard now. */
  position: () => number | null;
};

/** The width of an element in the pixels of the screen. */
function usePixelWidth(element: HTMLCanvasElement | null): number {
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    if (!element) {
      return;
    }
    const measure = (): void => {
      // Without a layout (a test) the picture is still asked for.
      const wide = element.clientWidth || OVERVIEW_COLUMNS;
      setWidth(Math.min(MAX_COLUMNS, Math.round(wide * (window.devicePixelRatio || 1))));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [element]);
  return width;
}

/** Draws the lowest and highest sample of each column as a bar. */
function useDrawing(element: HTMLCanvasElement | null, picture: AudioWaveform | null, gain: number, view: AudioRange): void {
  useEffect(() => {
    const columns = (picture?.peaks.length ?? 0) / 2;
    if (!element || !picture || columns === 0) {
      return;
    }
    const height = Math.round((element.clientHeight || 1) * (window.devicePixelRatio || 1));
    element.width = columns;
    element.height = height;
    const pen = element.getContext("2d");
    if (!pen) {
      return;
    }
    pen.fillStyle = getComputedStyle(element).color;
    const middle = height / 2;
    const scale = (gain * middle) / PEAK_SCALE;
    const shown = view.end - view.start;
    const drawn = picture.end - picture.start;
    for (let column = 0; column < columns; column += 1) {
      const low = Math.max(-middle, picture.peaks[column * 2] * scale);
      const high = Math.min(middle, picture.peaks[column * 2 + 1] * scale);
      // Until the next picture is there, the last one is moved to where its samples are now.
      const frame = picture.start + (column * drawn) / columns;
      const x = ((frame - view.start) / shown) * columns;
      pen.fillRect(x, middle - high, Math.max(1, drawn / shown), Math.max(1, high - low));
    }
  }, [element, picture, gain, view]);
}

/**
 * The sound as a picture: a click moves the playhead, a drag selects, and the strip below moves
 * the part that is shown. The engine hands out only the peaks, so a long song is as light as a
 * click.
 */
export function Waveform(props: WaveformProps) {
  const { source, edits, frames, rate, gain, view, onView, selection, onSelection, cursor, onCursor, playing, position } =
    props;
  const { t } = useTranslation("tools");
  const [canvas, setCanvas] = useState<HTMLCanvasElement | null>(null);
  const [strip, setStrip] = useState<HTMLCanvasElement | null>(null);
  const width = usePixelWidth(canvas);
  const stage = useRef<HTMLDivElement>(null);
  const playhead = useRef<HTMLElement>(null);
  const press = useRef<{ x: number; frame: number; drags: boolean } | null>(null);

  const whole = view.start === 0 && view.end === frames;
  const picture = useAudioWaveform(source, edits, whole ? null : view, width);
  const overview = useAudioWaveform(source, edits, null, whole ? 0 : OVERVIEW_COLUMNS);
  useDrawing(canvas, picture, gain, view);
  const everything = useMemo(() => ({ start: 0, end: frames }), [frames]);
  useDrawing(strip, overview, gain, everything);

  const shown = view.end - view.start;
  const percent = (frame: number): number => ((frame - view.start) / shown) * 100;
  const frameAt = (clientX: number): number => {
    const box = stage.current?.getBoundingClientRect();
    const share = box && box.width > 0 ? (clientX - box.left) / box.width : 0;
    return Math.round(view.start + Math.min(1, Math.max(0, share)) * shown);
  };

  // The playhead moves with the screen and not with React: sixty renders a second would be many.
  useEffect(() => {
    const line = playhead.current;
    if (!line) {
      return;
    }
    const place = (frame: number): void => {
      const at = ((frame - view.start) / (view.end - view.start)) * 100;
      line.style.left = `${at}%`;
      line.hidden = at < 0 || at > 100;
    };
    place(cursor);
    if (!playing) {
      return;
    }
    let request = 0;
    const follow = (): void => {
      place(position() ?? cursor);
      request = requestAnimationFrame(follow);
    };
    follow();
    return () => cancelAnimationFrame(request);
  }, [cursor, playing, position, view]);

  // React listens to the wheel passively, which could not keep the page from scrolling.
  const zoomNow = useRef({ view, frames, onView, frameAt });
  zoomNow.current = { view, frames, onView, frameAt };
  useEffect(() => {
    const element = stage.current;
    const onWheel = (event: WheelEvent): void => {
      const now = zoomNow.current;
      const wide = now.view.end - now.view.start;
      if (event.ctrlKey || event.metaKey) {
        event.preventDefault();
        const factor = event.deltaY > 0 ? WHEEL_ZOOM : 1 / WHEEL_ZOOM;
        now.onView(zoomAudioRange(now.view, factor, now.frameAt(event.clientX), now.frames));
        return;
      }
      const sideways = event.deltaX || (event.shiftKey ? event.deltaY : 0);
      if (sideways !== 0 && wide < now.frames) {
        event.preventDefault();
        const by = (Math.sign(sideways) * wide) / 10;
        now.onView(clampAudioRange({ start: now.view.start + by, end: now.view.end + by }, now.frames));
      }
    };
    element?.addEventListener("wheel", onWheel, { passive: false });
    return () => element?.removeEventListener("wheel", onWheel);
  }, []);

  const onPointerDown = (event: PointerEvent<HTMLDivElement>): void => {
    if (event.button === 0) {
      event.currentTarget.setPointerCapture?.(event.pointerId);
      press.current = { x: event.clientX, frame: frameAt(event.clientX), drags: false };
    }
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>): void => {
    const from = press.current;
    if (!from) {
      return;
    }
    from.drags ||= Math.abs(event.clientX - from.x) >= DRAG_PIXELS;
    if (from.drags) {
      const to = frameAt(event.clientX);
      onSelection(
        to === from.frame ? null : { start: Math.min(from.frame, to), end: Math.max(from.frame, to) },
      );
    }
  };
  const onPointerUp = (): void => {
    const from = press.current;
    press.current = null;
    if (from && !from.drags) {
      onSelection(null);
      onCursor(from.frame);
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const step = { ArrowLeft: -shown / 50, ArrowRight: shown / 50, Home: -frames, End: frames }[event.key];
    if (step !== undefined) {
      event.preventDefault();
      const moves = (frame: number): number => Math.round(Math.min(frames, Math.max(0, frame + step)));
      if (event.shiftKey) {
        // The end that moves is the one the playhead is not on.
        const anchor = cursor;
        const other = selection ? (selection.start === anchor ? selection.end : selection.start) : anchor;
        const to = moves(other);
        onSelection(to === anchor ? null : { start: Math.min(anchor, to), end: Math.max(anchor, to) });
      } else {
        onSelection(null);
        onCursor(moves(cursor));
      }
    } else if (event.key === "Escape" && selection) {
      event.preventDefault();
      onSelection(null);
    } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "a") {
      event.preventDefault();
      onSelection({ start: 0, end: frames });
    }
  };

  const pan = (event: PointerEvent<HTMLCanvasElement>): void => {
    if (event.buttons !== 1) {
      return;
    }
    const box = event.currentTarget.getBoundingClientRect();
    const middle = ((event.clientX - box.left) / (box.width || 1)) * frames;
    onView(clampAudioRange({ start: middle - shown / 2, end: middle + shown / 2 }, frames));
  };

  const time = (frame: number): string => formatAudioTime(frame / rate);
  return (
    <div className="tm-au-wave">
      <div
        ref={stage}
        className="tm-au-stage"
        role="slider"
        tabIndex={0}
        aria-label={t("audio.wave.aria")}
        aria-valuemin={0}
        aria-valuemax={frames}
        aria-valuenow={cursor}
        aria-valuetext={
          selection
            ? t("audio.wave.selected", { start: time(selection.start), end: time(selection.end) })
            : time(cursor)
        }
        data-audio-waveform={picture ? "ready" : "loading"}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onKeyDown={onKeyDown}
      >
        <canvas ref={setCanvas} aria-hidden="true" />
        {selection ? (
          <span
            className="tm-au-selection"
            style={{
              left: `${Math.max(0, percent(selection.start))}%`,
              right: `${Math.max(0, 100 - percent(selection.end))}%`,
            }}
            hidden={selection.end <= view.start || selection.start >= view.end}
          />
        ) : null}
        <i ref={playhead} className="tm-au-playhead" aria-hidden="true" />
      </div>
      <div className="tm-au-times" aria-hidden="true">
        {[0, 0.25, 0.5, 0.75, 1].map((share) => (
          <span key={share}>{time(view.start + share * shown)}</span>
        ))}
      </div>
      {whole ? null : (
        <div className="tm-au-overview">
          <canvas ref={setStrip} onPointerDown={pan} onPointerMove={pan} aria-hidden="true" />
          <span
            className="tm-au-window"
            style={{ left: `${(view.start / frames) * 100}%`, width: `${(shown / frames) * 100}%` }}
          />
        </div>
      )}
    </div>
  );
}
