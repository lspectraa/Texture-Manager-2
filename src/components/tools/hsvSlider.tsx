import { useId, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import { useRangeDoubleReset } from "../../hooks/useRangeDoubleReset";
import type { HsvDelta } from "../../domain/operations";

export type RgbColor = [number, number, number];
export type HsvChannel = keyof HsvDelta;

const TRACK_STOP_COUNT = 13;

export function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

export function applyValueDeltaRgb(
  r: number,
  g: number,
  b: number,
  valDelta: number,
): [number, number, number] {
  const d = clamp01(Math.abs(valDelta));
  if (valDelta >= 0) {
    return [r + (1 - r) * d, g + (1 - g) * d, b + (1 - b) * d];
  }
  return [r * (1 - d), g * (1 - d), b * (1 - d)];
}

export function rgbToHsv(r: number, g: number, b: number): [number, number, number] {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  const v = max;
  const s = max <= 1e-6 ? 0 : delta / max;
  let h = 0;
  if (delta > 1e-6) {
    if (max === r) {
      h = ((g - b) / delta) % 6;
    } else if (max === g) {
      h = (b - r) / delta + 2;
    } else {
      h = (r - g) / delta + 4;
    }
    h /= 6;
    if (h < 0) {
      h += 1;
    }
  }
  return [h, s, v];
}

export function hsvToRgb(h: number, s: number, v: number): [number, number, number] {
  const h6 = (((h % 1) + 1) % 1) * 6;
  const i = Math.floor(h6);
  const f = h6 - i;
  const p = v * (1 - s);
  const q = v * (1 - f * s);
  const t = v * (1 - (1 - f) * s);
  switch (i) {
    case 0:
      return [v, t, p];
    case 1:
      return [q, v, p];
    case 2:
      return [p, v, t];
    case 3:
      return [p, q, v];
    case 4:
      return [t, p, v];
    default:
      return [v, p, q];
  }
}

export function applyHsvDeltaToRgb(color: RgbColor, hsv: HsvDelta): RgbColor {
  let [h, s, v] = rgbToHsv(...color);
  h = ((h + hsv.hueDeg / 360) % 1 + 1) % 1;
  s = clamp01(s + hsv.satDelta);
  v = clamp01(v);
  return applyValueDeltaRgb(...hsvToRgb(h, s, v), hsv.valDelta);
}

export function rgbCss(color: RgbColor): string {
  return `rgb(${color.map((channel) => Math.round(clamp01(channel) * 255)).join(" ")})`;
}

export function buildHsvTrackGradient(
  baseColor: RgbColor,
  selectedHsv: HsvDelta,
  channel: HsvChannel,
  min: number,
  max: number,
): string {
  const stops = Array.from({ length: TRACK_STOP_COUNT }, (_, index) => {
    const position = index / (TRACK_STOP_COUNT - 1);
    const hsv = { ...selectedHsv, [channel]: min + (max - min) * position };
    return `${rgbCss(applyHsvDeltaToRgb(baseColor, hsv))} ${Math.round(position * 100)}%`;
  });
  return `linear-gradient(90deg, ${stops.join(", ")})`;
}

type HsvTrackVars = "--tm-geode-track" | "--tm-geode-thumb" | "--hsv-track" | "--hsv-thumb";

/**
 * Live track + thumb paint for a slider row. `--hsv-*` feeds the PC Slider C
 * meter (`.tm-sld-hsv`); `--tm-geode-*` feeds the Android range styling.
 */
export function sliderTrackStyle(
  gradient: string,
  thumbColor: RgbColor,
): CSSProperties & Record<HsvTrackVars, string> {
  const thumb = rgbCss(thumbColor);
  return {
    "--tm-geode-track": gradient,
    "--tm-geode-thumb": thumb,
    "--hsv-track": gradient,
    "--hsv-thumb": thumb,
  };
}

type HsvSliderRowProps = {
  label: string;
  channel: HsvChannel;
  min: number;
  max: number;
  step: number;
  value: number;
  trackStyle: CSSProperties;
  disabled?: boolean;
  onChange: (value: number) => void;
  onReset: () => void;
};

/** Readout units for a channel: hue in degrees, ±1 deltas shown as percent. */
export function hsvReadoutUnit(channel: HsvChannel): { scale: number; unit: string } {
  return channel === "hueDeg" ? { scale: 1, unit: "°" } : { scale: 100, unit: "%" };
}

/** "+80°", "-12%", "0°" — signed, rounded to the readout's whole units. */
export function formatHsvReadout(value: number, scale: number, unit: string, signed = true): string {
  const rounded = Math.round(value * scale);
  const normalized = Object.is(rounded, -0) ? 0 : rounded;
  return `${signed && normalized > 0 ? "+" : ""}${normalized}${unit}`;
}

/** Parses a typed readout ("+80°", "40", "-12 %") back into the slider's own units. */
export function parseHsvReadout(text: string, scale: number): number | null {
  const match = text.replace(",", ".").match(/[-+]?\d*\.?\d+/);
  if (!match) {
    return null;
  }
  const parsed = Number.parseFloat(match[0]);
  return Number.isFinite(parsed) ? parsed / scale : null;
}

type LiveHsvSliderProps = {
  label: string;
  min: number;
  max: number;
  step: number;
  value: number;
  /** Readout scale (100 shows a ±1 delta as ±100%). */
  scale: number;
  unit: string;
  signed?: boolean;
  trackStyle: CSSProperties;
  disabled?: boolean;
  onChange: (value: number) => void;
  onReset: () => void;
};

/**
 * PC live HSV row (Slider C + `.tm-sld-hsv`, SPEC §6 / §7.4): label and an
 * editable readout on top, the pill meter painted by `--hsv-track` with a
 * thumb tinted by `--hsv-thumb`. The native range keeps the real min/max/step.
 */
export function LiveHsvSlider({
  label,
  min,
  max,
  step,
  value,
  scale,
  unit,
  signed = true,
  trackStyle,
  disabled = false,
  onChange,
  onReset,
}: LiveHsvSliderProps) {
  const reset = useRangeDoubleReset(onReset);
  const labelId = useId();
  const [draft, setDraft] = useState<string | null>(null);
  const cancelRef = useRef(false);
  const selectOnMouseUpRef = useRef(false);
  const clamp =(next: number): number => Math.min(max, Math.max(min, next));
  const decimals = Math.max(0, (String(step).split(".")[1] ?? "").length);
  const roundToStep = (next: number): number => Number((Math.round(next / step) * step).toFixed(decimals));
  const safe = Number.isFinite(value) ? clamp(value) : clamp(0);
  const pct = max > min ? ((safe - min) / (max - min)) * 100 : 50;
  const readout = formatHsvReadout(safe, scale, unit, signed);
  const style = { ...trackStyle, "--p": `${pct.toFixed(2)}%` } as CSSProperties;

  const commit = () => {
    if (cancelRef.current) {
      cancelRef.current = false;
      setDraft(null);
      return;
    }
    if (draft === null) {
      return;
    }
    const parsed = parseHsvReadout(draft, scale);
    setDraft(null);
    if (parsed !== null) {
      onChange(clamp(roundToStep(parsed)));
    }
  };

  const onReadoutKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") {
      // Blur commits (onBlur), so Enter and click-away share one path.
      event.currentTarget.blur();
    } else if (event.key === "Escape") {
      cancelRef.current = true;
      event.currentTarget.blur();
    } else if (event.key === "ArrowUp" || event.key === "ArrowDown") {
      event.preventDefault();
      setDraft(null);
      onChange(clamp(roundToStep(safe + (event.key === "ArrowUp" ? step : -step))));
    }
  };

  return (
    <div className={`tm-sld-c tm-sld-hsv${disabled ? " is-disabled" : ""}`} style={style}>
      <span className="tm-sld-lab" id={labelId}>
        {label}
      </span>
      <span className="tm-sld-val">
        <input
          type="text"
          inputMode="decimal"
          aria-labelledby={labelId}
          value={draft ?? readout}
          disabled={disabled}
          onFocus={(event) => {
            // Select synchronously: a deferred select() can land after Enter blurred the field and refocus it.
            event.currentTarget.select();
          }}
          onMouseDown={(event) => {
            selectOnMouseUpRef.current = document.activeElement !== event.currentTarget;
          }}
          onMouseUp={(event) => {
            // Keep the focus-time selection when focus came from this click.
            if (selectOnMouseUpRef.current) {
              selectOnMouseUpRef.current = false;
              event.preventDefault();
            }
          }}
          onChange={(event) => setDraft(event.currentTarget.value)}
          onBlur={commit}
          onKeyDown={onReadoutKey}
        />
      </span>
      <span className="tm-meter">
        <i />
        <span className="tm-meter-thumb" aria-hidden="true" />
        <input
          type="range"
          min={min}
          max={max}
          step={step}
          value={safe}
          disabled={disabled}
          aria-labelledby={labelId}
          aria-valuetext={readout}
          onChange={(event) => onChange(Number(event.currentTarget.value))}
          {...reset}
        />
      </span>
    </div>
  );
}

/** Base → live swatch pair above a live HSV group (mock `.hsv-preview`). */
export function HsvPreviewSwatches({
  base,
  live,
  baseLabel,
  liveLabel,
}: {
  base: RgbColor;
  live: RgbColor;
  baseLabel: string;
  liveLabel: string;
}) {
  return (
    <div className="tm-hsv-preview">
      <span className="tm-hsv-swatch is-base" style={{ background: rgbCss(base) }} role="img" aria-label={baseLabel} />
      <span className="tm-hsv-arrow" aria-hidden="true">
        →
      </span>
      <span className="tm-hsv-swatch is-live" style={{ background: rgbCss(live) }} role="img" aria-label={liveLabel} />
    </div>
  );
}

/**
 * Live HSV row on both shells (SPEC §5.5 / §6): one label-row readout, no in-track
 * badge, track painted by `--hsv-track`, thumb by `--hsv-thumb`.
 */
export function HsvSliderRow(props: HsvSliderRowProps) {
  const { scale, unit } = hsvReadoutUnit(props.channel);
  return (
    <LiveHsvSlider
      label={props.label}
      min={props.min}
      max={props.max}
      step={props.step}
      value={props.value}
      scale={scale}
      unit={unit}
      trackStyle={props.trackStyle}
      disabled={props.disabled}
      onChange={props.onChange}
      onReset={props.onReset}
    />
  );
}

/** "+80° · +40% · +20%" summary of a channel triple (sheet row meta on Android). */
export function formatHsvSummary(hsv: HsvDelta): string {
  const part = (channel: HsvChannel, value: number) => {
    const { scale, unit } = hsvReadoutUnit(channel);
    return formatHsvReadout(value, scale, unit, true);
  };
  return `${part("hueDeg", hsv.hueDeg)} · ${part("satDelta", hsv.satDelta)} · ${part("valDelta", hsv.valDelta)}`;
}
