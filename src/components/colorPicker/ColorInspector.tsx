import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { Pipette, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  hexToHsv,
  hexToRgbBytes,
  hsvToHex,
  normalizeHexColor,
  rgbBytesToHex,
  type Hsv,
} from "../../domain/color";
import { useMobileBackLayer } from "../../hooks/useMobileBackLayer";
import { useTouchSwipeDownDismiss } from "../../hooks/useTouchSwipeDownDismiss";
import { isMacPlatform, isMobileShell } from "../../utils/platform";
import { PickerField, parseChannel } from "./PickerField";
import { PickerSlider, capturePointer, clampTo } from "./PickerSlider";
import { recordRecentColor, useRecentColors } from "./recentColors";
import { useDockBelow } from "./useDockBelow";
import { useKeyboardInset } from "./useKeyboardInset";

export type ColorPickerAlpha = {
  /** 0–1. */
  value: number;
  step?: number;
  /** What a double-click on the alpha sliders goes back to. */
  defaultValue?: number;
  resetHint?: string;
};

export type ColorPickerGradient = {
  stops: readonly { color: string; location: number }[];
  selected: number;
  onSelect: (index: number) => void;
};

export type ColorInspectorProps = {
  /** What the trigger's `aria-controls` refers to. */
  id: string;
  title: string;
  /** `#RRGGBB`. */
  value: string;
  alpha?: ColorPickerAlpha;
  /** The colour stops of the gradient this colour belongs to. */
  gradient?: ColorPickerGradient;
  /** Which colour is edited. When it changes the inspector starts over with the new one. */
  target?: string | number;
  /** Smaller on a computer, for the Icon Editor's Colors panel, where the palette stands above it. */
  compact?: boolean;
  /** The field to line up with, inside a grid of fields. */
  dockTo?: RefObject<HTMLElement | null>;
  /** Moves the focus into the inspector as it opens. */
  focusOnOpen?: boolean;
  /**
   * What is edited has several colours, and `value` is only the one to start from: choosing just
   * that colour is a change as well.
   */
  mixed?: boolean;
  /** Every change, live. `color` is uppercase `#RRGGBB`; `alpha` is there when the picker has it. */
  onChange: (color: string, alpha?: number) => void;
  /** A drag, a key press or an entry is over. */
  onCommit?: () => void;
  /** Close, and give the focus back to the trigger. */
  onClose: () => void;
};

type EyeDropperWindow = Window & {
  EyeDropper?: new () => { open: () => Promise<{ sRGBHex: string }> };
};

const HUE_RAMP = "#f00,#ff0 17%,#0f0 33%,#0ff 50%,#00f 67%,#f0f 83%,#f00";
const ALPHA_STEP = 0.01;
const FOCUSABLE = 'button:not(:disabled):not([tabindex="-1"]), input:not([tabindex="-1"]), [tabindex="0"]';

type ChannelRows = "rgb" | "hsv";
/** The rows that were shown last, for the next picker that opens. */
let lastChannelRows: ChannelRows = "rgb";

const cssWithAlpha = (hex: string, alpha: number): string =>
  `rgba(${hexToRgbBytes(hex).join(",")},${alpha})`;

/** Moves the focus among the buttons of a group, for its arrow keys. */
function focusNeighbour(event: KeyboardEvent<HTMLElement>, selector: string): void {
  const items = [...event.currentTarget.querySelectorAll<HTMLElement>(selector)];
  const at = items.indexOf(document.activeElement as HTMLElement);
  const row = items.filter((item) => item.offsetTop === items[0]?.offsetTop).length;
  const steps: Record<string, number> = {
    ArrowRight: 1,
    ArrowLeft: -1,
    ArrowDown: row,
    ArrowUp: -row,
  };
  const by = steps[event.key];
  if (at < 0 || by === undefined) {
    return;
  }
  event.preventDefault();
  event.stopPropagation();
  items[at + by]?.focus();
}

/**
 * The colour picker of the app: the docked inspector on a computer, a bottom sheet on Android.
 * Changes apply live and nothing changes by opening it.
 */
export function ColorInspector({
  id,
  title,
  value,
  alpha,
  gradient,
  target = "",
  compact = false,
  dockTo,
  focusOnOpen = false,
  mixed = false,
  onChange,
  onCommit,
  onClose,
}: ColorInspectorProps) {
  const { t } = useTranslation("common");
  const mobile = isMobileShell();
  const rootRef = useRef<HTMLDivElement>(null);
  const hex = normalizeHexColor(value) ?? "#000000";
  const alphaValue = alpha ? clampTo(alpha.value, 0, 1) : 1;
  const alphaStep = alpha?.step ?? ALPHA_STEP;

  // The HSV being edited holds more than the colour does: the hue of a grey, for one. It counts
  // for as long as it stands for the colour that is set.
  const [edited, setEdited] = useState<Hsv>(() => hexToHsv(hex));
  const hsv = hsvToHex(edited) === hex ? edited : hexToHsv(hex, edited);
  const [before, setBefore] = useState({ target, hex, alpha: alphaValue });
  if (before.target !== target) {
    setBefore({ target, hex, alpha: alphaValue });
    setEdited(hexToHsv(hex));
  }

  const [announcement, setAnnouncement] = useState("");
  /** The colour as handlers see it, also when several events come before the next render. */
  const live = useRef({ hex, hsv, alpha: alphaValue, target, onChange, onCommit });
  useLayoutEffect(() => {
    live.current = { hex, hsv, alpha: alphaValue, target, onChange, onCommit };
  });
  /** A change that is not committed yet. */
  const changed = useRef(false);
  /** The colour made here that is not among the recent ones yet. */
  const made = useRef<{ hex: string; target: string | number } | null>(null);

  const describe = useCallback(
    (color: string, opacity: number): string =>
      alpha ? t("colorPicker.colorWithAlpha", { hex: color, alpha: opacity.toFixed(2) }) : color,
    [alpha, t],
  );
  const describeRef = useRef(describe);
  describeRef.current = describe;

  const commit = useCallback((): void => {
    if (!changed.current) {
      return;
    }
    changed.current = false;
    live.current.onCommit?.();
    setAnnouncement(describeRef.current(live.current.hex, live.current.alpha));
  }, []);
  const remember = useCallback((): void => {
    if (made.current) {
      recordRecentColor(made.current.hex);
      made.current = null;
    }
  }, []);

  const emit = (nextHex: string, nextAlpha: number): void => {
    const now = live.current;
    if (!mixed && nextHex === now.hex && nextAlpha === now.alpha) {
      return;
    }
    if (nextHex !== now.hex) {
      made.current = { hex: nextHex, target };
    }
    now.hex = nextHex;
    now.alpha = nextAlpha;
    changed.current = true;
    if (alpha) {
      now.onChange(nextHex, nextAlpha);
    } else {
      now.onChange(nextHex);
    }
  };
  const setHsv = (patch: Partial<Hsv>): void => {
    const next = { ...live.current.hsv, ...patch };
    live.current.hsv = next;
    setEdited(next);
    emit(hsvToHex(next), live.current.alpha);
  };
  const setHex = (nextHex: string): void => {
    const next = hexToHsv(nextHex, live.current.hsv);
    live.current.hsv = next;
    setEdited(next);
    emit(nextHex, live.current.alpha);
  };
  const setAlpha = (next: number): void => emit(live.current.hex, clampTo(next, 0, 1));
  /** A colour that is chosen in one go: typed, from the recent ones, or from the screen. */
  const choose = (nextHex: string): void => {
    setHex(nextHex);
    commit();
    made.current = null;
    recordRecentColor(nextHex);
  };

  useEffect(() => {
    const color = made.current;
    if (!color) {
      return;
    }
    if (color.target !== target) {
      // The picker went on to another colour, so this one is finished.
      commit();
      remember();
    } else if (color.hex !== hex) {
      // Undone, or set elsewhere.
      made.current = null;
    }
  }, [commit, hex, remember, target]);
  useEffect(
    () => () => {
      commit();
      remember();
    },
    [commit, remember],
  );

  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const requestClose = useMobileBackLayer(mobile, onClose);

  // The sheet takes the focus, so that Back, Escape and Tab stay in it. Its trigger gets it back.
  const focusFirst = focusOnOpen && !mobile;
  useEffect(() => {
    const root = rootRef.current;
    if (mobile) {
      root?.focus({ preventScroll: true });
    } else if (focusFirst) {
      root?.querySelector<HTMLElement>(FOCUSABLE)?.focus();
    }
  }, [focusFirst, mobile]);
  useDockBelow(rootRef, dockTo);
  // The fields further down move away for the inspector, which can put it below the edge.
  useEffect(() => {
    if (!mobile) {
      rootRef.current?.scrollIntoView?.({ block: "nearest" });
    }
  }, [mobile, target]);
  useKeyboardInset(rootRef, mobile);
  const { surfaceRef, style: swipeStyle } = useTouchSwipeDownDismiss({
    enabled: mobile,
    onDismiss: requestClose,
    excludeSelector: "button",
  });

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      requestClose();
      return;
    }
    if (!mobile || event.key !== "Tab") {
      return;
    }
    const items = [...event.currentTarget.querySelectorAll<HTMLElement>(FOCUSABLE)];
    const edge = event.shiftKey ? items[0] : items[items.length - 1];
    const active = document.activeElement;
    if (active === edge || active === event.currentTarget) {
      event.preventDefault();
      (event.shiftKey ? items[items.length - 1] : items[0])?.focus();
    }
  };

  const recent = useRecentColors();
  const [rows, setRows] = useState<ChannelRows>(lastChannelRows);
  const showRows = (next: ChannelRows): void => {
    lastChannelRows = next;
    setRows(next);
  };

  const svDrag = useRef(false);
  const setFromSvPointer = (event: PointerEvent<HTMLDivElement>): void => {
    const box = event.currentTarget.getBoundingClientRect();
    setHsv({
      s: clampTo((event.clientX - box.left) / Math.max(1, box.width), 0, 1),
      v: 1 - clampTo((event.clientY - box.top) / Math.max(1, box.height), 0, 1),
    });
  };
  const endSvDrag = (): void => {
    if (svDrag.current) {
      svDrag.current = false;
      commit();
    }
  };
  const onSvKeyDown = (event: KeyboardEvent<HTMLElement>, axis: "s" | "v"): void => {
    const by = event.shiftKey ? 0.1 : 0.01;
    const now = live.current.hsv;
    // On whole percents, so that the steps match the numbers that are shown.
    const step = (from: number, delta: number): number =>
      clampTo(Math.round((from + delta) * 100) / 100, 0, 1);
    const target: Record<string, Partial<Hsv>> = {
      ArrowRight: { s: step(now.s, by) },
      ArrowLeft: { s: step(now.s, -by) },
      ArrowUp: { v: step(now.v, by) },
      ArrowDown: { v: step(now.v, -by) },
      Home: { [axis]: 0 },
      End: { [axis]: 1 },
    };
    const patch = target[event.key];
    if (!patch || event.ctrlKey || event.metaKey || event.altKey) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    setHsv(patch);
  };

  const EyeDropper = (window as EyeDropperWindow).EyeDropper;
  const pickFromScreen = async (): Promise<void> => {
    if (!EyeDropper) {
      return;
    }
    try {
      const picked = normalizeHexColor((await new EyeDropper().open()).sRGBHex);
      if (picked && mounted.current) {
        choose(picked);
      }
    } catch {
      // Cancelled with Escape: the colour stays as it is.
    }
  };

  const [red, green, blue] = hexToRgbBytes(hex);
  const pureHue = hsvToHex({ h: hsv.h, s: 1, v: 1 });
  const hue = Math.round(hsv.h);
  const percent = (part: number): string => `${Math.round(part * 100)}%`;
  const ramp = (from: string, to: string): string => `linear-gradient(90deg,${from},${to})`;

  const channel = (props: {
    letter: string;
    label: string;
    value: number;
    max: number;
    step?: number;
    text: string;
    track: string;
    thumb?: string;
    wide?: boolean;
    hint?: string;
    className?: string;
    set: (value: number) => void;
    onReset?: () => void;
  }): ReactNode => {
    const step = props.step ?? 1;
    const enter = (next: number): void =>
      props.set(clampTo(Math.round(next / step) * step, 0, props.max));
    return (
      <div className={`tm-cp-row${props.wide ? " is-wide" : ""}`} key={props.letter}>
        <span className="tm-cp-lab" aria-hidden="true">
          {props.letter}
        </span>
        <PickerSlider
          label={props.label}
          value={props.value}
          max={props.max}
          step={step}
          valueText={props.text}
          track={props.track}
          thumb={props.thumb ?? hex}
          hint={props.hint}
          className={props.className}
          onChange={props.set}
          onEnd={commit}
          onReset={props.onReset}
        />
        <PickerField
          label={props.label}
          className="tm-cp-num"
          numeric
          shown={props.text}
          onEnter={(text) => {
            const next = parseChannel(text);
            if (next !== null) {
              enter(next);
              commit();
            }
          }}
          onStep={(steps) => enter(props.value + steps * step)}
          onStepEnd={commit}
        />
      </div>
    );
  };
  const byte = (index: 0 | 1 | 2, letter: string, label: string): ReactNode => {
    const withByte = (next: number): string => {
      const rgb = hexToRgbBytes(live.current.hex);
      rgb[index] = next;
      return rgbBytesToHex(rgb);
    };
    const end = (next: number): string => {
      const rgb: [number, number, number] = [red, green, blue];
      rgb[index] = next;
      return rgbBytesToHex(rgb);
    };
    const now = [red, green, blue][index];
    return channel({
      letter,
      label,
      value: now,
      max: 255,
      text: String(now),
      track: ramp(end(0), end(255)),
      set: (next) => setHex(withByte(next)),
    });
  };

  const resetAlpha =
    alpha?.defaultValue === undefined ? undefined : () => setAlpha(alpha.defaultValue ?? 1);
  const showSystemPicker = !mobile && isMacPlatform();
  const systemInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    // React has no event for the end of a choice in a colour input, only for every step of it.
    const input = systemInput.current;
    const done = (): void => {
      commit();
      remember();
    };
    input?.addEventListener("change", done);
    return () => input?.removeEventListener("change", done);
  }, [commit, remember]);

  const titleId = useId();
  const rowsButton = (value: ChannelRows, label: string, hint: string): ReactNode => (
    <button
      type="button"
      role="radio"
      aria-checked={rows === value}
      tabIndex={rows === value ? 0 : -1}
      title={hint}
      onClick={() => showRows(value)}
    >
      {label}
    </button>
  );

  const inspector = (
    <div
      ref={rootRef}
      id={id}
      className={`tm-cp${mobile ? " is-sheet" : compact ? " is-compact" : ""}`}
      style={mobile ? swipeStyle : undefined}
      onKeyDown={onKeyDown}
      {...(mobile
        ? { role: "dialog", "aria-modal": true, "aria-labelledby": titleId, tabIndex: -1 }
        : { role: "group", "aria-label": title })}
    >
      <div
        className="tm-cp-head"
        ref={(node) => {
          surfaceRef.current = node;
        }}
      >
        {mobile ? <span className="tm-cp-handle" aria-hidden="true" /> : null}
        <span className="tm-cp-title" id={titleId}>
          {title}
        </span>
        <span
          className="tm-cp-seg"
          role="radiogroup"
          aria-label={t("colorPicker.channelsAria")}
          onKeyDown={(event) => {
            if (event.key.startsWith("Arrow")) {
              event.preventDefault();
              event.stopPropagation();
              showRows(rows === "rgb" ? "hsv" : "rgb");
              const other = event.currentTarget.querySelector<HTMLElement>('[tabindex="-1"]');
              other?.focus();
            }
          }}
        >
          {rowsButton("rgb", "RGB", t("colorPicker.showRgbHint"))}
          {rowsButton("hsv", "HSV", t("colorPicker.showHsvHint"))}
        </span>
        {mobile ? (
          <button
            type="button"
            className="tm-cp-close"
            aria-label={t("colorPicker.close")}
            onClick={requestClose}
          >
            <X size={20} strokeWidth={2} aria-hidden />
          </button>
        ) : null}
      </div>

      {gradient ? <GradientStops {...gradient} /> : null}

      <div className="tm-cp-top">
        <div
          className="tm-cp-sv"
          style={{ background: pureHue }}
          onPointerDown={(event) => {
            if (event.button !== 0) {
              return;
            }
            // The focus goes to the handle, and stays there for the arrow keys.
            event.preventDefault();
            event.currentTarget
              .querySelector<HTMLElement>('[role="slider"]')
              ?.focus({ preventScroll: true });
            svDrag.current = true;
            capturePointer(event);
            setFromSvPointer(event);
          }}
          onPointerMove={(event) => {
            if (svDrag.current) {
              setFromSvPointer(event);
            }
          }}
          onPointerUp={endSvDrag}
          onPointerCancel={endSvDrag}
          onLostPointerCapture={endSvDrag}
        >
          <i className="tm-cp-sv-white" />
          <i className="tm-cp-sv-black" />
          <span
            className="tm-cp-sv-thumb"
            style={{ "--cp-s": hsv.s, "--cp-v": hsv.v, background: hex } as CSSProperties}
          >
            {(["s", "v"] as const).map((axis) => (
              <span
                key={axis}
                role="slider"
                tabIndex={0}
                aria-label={t(axis === "s" ? "colorPicker.saturation" : "colorPicker.brightness")}
                aria-orientation={axis === "s" ? "horizontal" : "vertical"}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(hsv[axis] * 100)}
                aria-valuetext={percent(hsv[axis])}
                onKeyDown={(event) => onSvKeyDown(event, axis)}
                onKeyUp={commit}
                onBlur={commit}
              />
            ))}
          </span>
        </div>
        <PickerSlider
          label={t("colorPicker.hue")}
          value={hue}
          max={360}
          step={1}
          valueText={`${hue}°`}
          direction="down"
          track={`linear-gradient(180deg,${HUE_RAMP})`}
          thumb={pureHue}
          onChange={(h) => setHsv({ h })}
          onEnd={commit}
        />
        {alpha ? (
          <PickerSlider
            label={t("colorPicker.alpha")}
            value={alphaValue}
            max={1}
            step={alphaStep}
            valueText={alphaValue.toFixed(2)}
            direction="up"
            track={`linear-gradient(180deg,${hex},${cssWithAlpha(hex, 0)})`}
            thumb={cssWithAlpha(hex, alphaValue)}
            className="is-alpha"
            hint={alpha.resetHint}
            onChange={setAlpha}
            onEnd={commit}
            onReset={resetAlpha}
          />
        ) : null}
        <span className="tm-cp-compare" aria-hidden="true">
          <i style={{ background: cssWithAlpha(before.hex, before.alpha) }} />
          <i style={{ background: cssWithAlpha(hex, alphaValue) }} />
        </span>
      </div>

      <div className="tm-cp-rows">
        {channel({
          letter: "H",
          label: t("colorPicker.hue"),
          value: hue,
          max: 360,
          text: `${hue}°`,
          track: `linear-gradient(90deg,${HUE_RAMP})`,
          thumb: pureHue,
          wide: true,
          set: (h) => setHsv({ h }),
        })}
        {channel({
          letter: "S",
          label: t("colorPicker.saturation"),
          value: Math.round(hsv.s * 100),
          max: 100,
          text: percent(hsv.s),
          track: ramp(hsvToHex({ ...hsv, s: 0 }), hsvToHex({ ...hsv, s: 1 })),
          set: (s) => setHsv({ s: s / 100 }),
        })}
        {channel({
          letter: "V",
          label: t("colorPicker.brightness"),
          value: Math.round(hsv.v * 100),
          max: 100,
          text: percent(hsv.v),
          track: ramp("#000", hsvToHex({ ...hsv, v: 1 })),
          set: (v) => setHsv({ v: v / 100 }),
        })}
        {rows === "rgb" ? (
          <>
            {byte(0, "R", t("colorPicker.red"))}
            {byte(1, "G", t("colorPicker.green"))}
            {byte(2, "B", t("colorPicker.blue"))}
          </>
        ) : null}
        {alpha
          ? channel({
              letter: "A",
              label: t("colorPicker.alpha"),
              value: alphaValue,
              max: 1,
              step: alphaStep,
              text: alphaValue.toFixed(2),
              track: ramp(cssWithAlpha(hex, 0), hex),
              thumb: cssWithAlpha(hex, alphaValue),
              className: "is-alpha",
              hint: alpha.resetHint,
              set: setAlpha,
              onReset: resetAlpha,
            })
          : null}
      </div>

      <div className="tm-cp-entry">
        {EyeDropper ? (
          <button
            type="button"
            className="tm-cp-eye"
            aria-label={t("colorPicker.eyedropper")}
            title={t("colorPicker.eyedropper")}
            onClick={() => void pickFromScreen()}
          >
            <Pipette size={15} strokeWidth={2} aria-hidden />
          </button>
        ) : null}
        <span className="tm-cp-hex">
          <span aria-hidden="true">HEX</span>
          <PickerField
            label={t("colorPicker.hex")}
            className="tm-cp-hex-input"
            shown={hex}
            onEnter={(text) => {
              const next = normalizeHexColor(text);
              if (next) {
                choose(next);
              }
            }}
          />
        </span>
        <span className="tm-cp-chip" aria-hidden="true">
          <i style={{ background: cssWithAlpha(hex, alphaValue) }} />
        </span>
      </div>

      {recent.length > 0 ? (
        <div className="tm-cp-recent">
          <span className="tm-cp-lab" aria-hidden="true">
            {t("colorPicker.recent")}
          </span>
          <div
            className="tm-cp-swatches"
            role="group"
            aria-label={t("colorPicker.recentAria")}
            onKeyDown={(event) => focusNeighbour(event, "button")}
          >
            {recent.map((color, index) => (
              <button
                key={color}
                type="button"
                className={color === hex ? "is-selected" : undefined}
                style={{ background: color }}
                aria-label={color}
                aria-pressed={color === hex}
                title={color}
                tabIndex={index === 0 ? 0 : -1}
                onClick={() => choose(color)}
              />
            ))}
          </div>
        </div>
      ) : null}

      {showSystemPicker ? (
        <div className="tm-cp-system">
          <button type="button" onClick={() => systemInput.current?.click()}>
            {t("colorPicker.systemPicker")}
          </button>
          <span>{t("colorPicker.systemPickerHint")}</span>
          {/* Only the way to the panel of macOS, which has a magnifier: WebKit opens it for a
              colour input. It is never shown. */}
          <input
            ref={systemInput}
            type="color"
            value={hex.toLowerCase()}
            tabIndex={-1}
            aria-hidden="true"
            onChange={(event) => {
              const picked = normalizeHexColor(event.currentTarget.value);
              if (picked) {
                setHex(picked);
              }
            }}
          />
        </div>
      ) : null}
      <span className="tm-cp-status" role="status">
        {announcement}
      </span>
    </div>
  );

  return mobile ? (
    createPortal(
      <div className="tm-cp-sheet-root">
        <button
          type="button"
          className="tm-cp-sheet-back"
          tabIndex={-1}
          aria-label={t("colorPicker.close")}
          onClick={requestClose}
        />
        {inspector}
      </div>,
      document.body,
    )
  ) : (
    <div className="tm-cp-dock">{inspector}</div>
  );
}

/** The gradient a colour stop belongs to, with a marker for every stop. */
function GradientStops({ stops, selected, onSelect }: ColorPickerGradient) {
  const { t } = useTranslation("common");
  const markers = stops
    .map((stop, index) => ({ ...stop, index }))
    .sort((a, b) => a.location - b.location);
  const css = markers.map((stop) => `${stop.color} ${stop.location}%`).join(",");
  return (
    <div className="tm-cp-gradient">
      <div className="tm-cp-gradient-line">
        <span className="tm-cp-lab">
          {t("colorPicker.stopOf", { number: selected + 1, count: stops.length })}
        </span>
        <span className="tm-cp-lab">{stops[selected]?.location ?? 0}%</span>
      </div>
      <div
        className="tm-cp-gradient-bar"
        style={{ background: `linear-gradient(90deg,${css})` }}
        role="group"
        aria-label={t("colorPicker.stopsAria")}
        onKeyDown={(event) => focusNeighbour(event, "button")}
      >
        {markers.map((stop) => (
          <button
            key={stop.index}
            type="button"
            className={stop.index === selected ? "is-selected" : undefined}
            style={{ left: `${stop.location}%`, background: stop.color }}
            aria-label={t("colorPicker.stopAria", {
              number: stop.index + 1,
              hex: stop.color,
              location: stop.location,
            })}
            aria-pressed={stop.index === selected}
            tabIndex={stop.index === selected ? 0 : -1}
            onClick={() => onSelect(stop.index)}
          />
        ))}
      </div>
    </div>
  );
}
