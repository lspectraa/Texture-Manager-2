import { useEffect, useId, useRef, type CSSProperties, type ReactNode, type Ref } from "react";
import { Plus, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  FX_LIMITS,
  MASS_FX_BLEND_MODES,
  MASS_FX_CONTOUR_PRESETS,
  addMassFxContourPoint,
  defaultMassFxContourPoint,
  defaultMassFxGradientStop,
  massFxContourPoints,
  massFxGradientCss,
  massFxHexToRgb,
  massFxRgbToHex,
  type MassFxBlendMode,
  type MassFxColorStop,
  type MassFxContour,
  type MassFxContourPreset,
  type MassFxGradient,
  type MassFxGradientFill,
  type MassFxGradientMethod,
  type MassFxGradientStyle,
  type MassFxOpacityStop,
  type MassFxPatternFill,
  type MassFxRgb,
} from "../../../domain/massFx";
import { useRangeDoubleReset } from "../../../hooks/useRangeDoubleReset";
import { ColorInspector } from "../../colorPicker/ColorInspector";
import { ColorTrigger } from "../../colorPicker/ColorTrigger";
import { useColorPicker, type ColorPickerControl } from "../../colorPicker/useColorPicker";
import { ToolCheckboxField, ToolSelectField } from "../layout";
import { useFxPage, useFxTool } from "./fxTool";
import { PatternPicker } from "./PatternPicker";

/** The units a value is shown in; the text itself comes from the translations. */
export type FxUnit = "px" | "percent" | "degrees" | "none";

const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value));

type FxSliderProps = {
  label: string;
  value: number;
  min: number;
  max: number;
  unit?: FxUnit;
  /** Where the slider ends when the number field allows more (Photoshop's long ranges). */
  sliderMax?: number;
  /** What a double-click or a double-tap on the slider goes back to. */
  defaultValue: number;
  disabled?: boolean;
  /**
   * Set while the slider stands for several things that have different values: the word to show
   * instead of a number. `value` is not shown then, and any number the user gives is a change.
   */
  mixed?: string;
  onChange: (value: number) => void;
};

/**
 * A Photoshop value row: a slider to drag and the number to type, in Photoshop's unit. Icon FX,
 * whose icons are small enough for a single pixel to matter, has buttons for one step as well.
 */
export function FxSlider({
  label,
  value,
  min,
  max,
  unit = "none",
  sliderMax,
  defaultValue,
  disabled = false,
  mixed,
  onChange,
}: FxSliderProps) {
  const { t } = useTranslation("tools");
  const id = useId();
  const hasStepButtons = useFxTool() === "iconFx";
  const doubleReset = useRangeDoubleReset(() => {
    if (!disabled) {
      onChange(clamp(defaultValue, min, max));
    }
  });
  const top = sliderMax ?? max;
  // With nothing to show, the slider waits where a double-click would put it.
  const shownValue = mixed === undefined ? value : defaultValue;
  const safe = Number.isFinite(shownValue) ? clamp(shownValue, min, max) : min;
  const shown = clamp(safe, min, top);
  const pct = top > min ? ((shown - min) / (top - min)) * 100 : 0;
  const style = { "--p": `${pct.toFixed(2)}%` } as CSSProperties;
  const unitText = unit === "none" ? "" : t(`massFx.units.${unit}`);
  const stepButton = (step: -1 | 1) => {
    const name = t(step < 0 ? "massFx.decreaseByOne" : "massFx.increaseByOne", { label });
    return (
      <button
        type="button"
        className="tm-step-btn"
        aria-label={name}
        title={name}
        disabled={disabled || (step < 0 ? safe <= min : safe >= max)}
        onClick={() => onChange(clamp(safe + step, min, max))}
      >
        {step < 0 ? "−" : "+"}
      </button>
    );
  };
  const meter = (
    <span className="tm-meter">
      <i />
      <input
        type="range"
        min={min}
        max={top}
        step={1}
        value={shown}
        disabled={disabled}
        aria-label={label}
        aria-valuetext={mixed ?? `${safe}${unitText ? ` ${unitText}` : ""}`}
        title={t("particleEditor.fields.resetHint")}
        onChange={(event) => onChange(Number(event.currentTarget.value))}
        {...doubleReset}
      />
    </span>
  );
  return (
    <div
      className={`tm-sld-c tm-fx-sld${disabled ? " is-disabled" : ""}${mixed === undefined ? "" : " is-mixed"}`}
      style={style}
    >
      <label className="tm-sld-lab" htmlFor={id}>
        {label}
      </label>
      <span className="tm-sld-val">
        <input
          id={id}
          type="number"
          min={min}
          max={max}
          step={1}
          value={mixed === undefined ? safe : ""}
          placeholder={mixed}
          style={mixed === undefined ? undefined : { width: `${Math.max(6, mixed.length + 2)}ch` }}
          disabled={disabled}
          onChange={(event) => {
            const next = Number.parseInt(event.currentTarget.value, 10);
            if (Number.isFinite(next)) {
              onChange(clamp(next, min, max));
            }
          }}
        />
        {unitText && mixed === undefined ? <span className="tm-fx-unit">{unitText}</span> : null}
      </span>
      {hasStepButtons ? (
        <span className="tm-fx-steps">
          {stepButton(-1)}
          {meter}
          {stepButton(1)}
        </span>
      ) : (
        meter
      )}
    </div>
  );
}

type FxColorProps = {
  label: string;
  value: MassFxRgb;
  disabled?: boolean;
  onChange: (value: MassFxRgb) => void;
};

/** `#RRGGBB` as the colour picker has it. */
const pickerHex = (color: MassFxRgb): string => massFxRgbToHex(color).toUpperCase();

/** A colour with its label: the swatch that opens the picker, and the hex value beside it. */
function FxColorField({
  label,
  value,
  trigger,
  ref,
}: {
  label: string;
  value: MassFxRgb;
  trigger: ReturnType<ColorPickerControl["triggerProps"]>;
  ref?: Ref<HTMLDivElement>;
}) {
  return (
    <div ref={ref} className={`tm-fld tm-fx-color${trigger.disabled ? " is-disabled" : ""}`}>
      <span className="tm-fld-lab" aria-hidden="true">
        {label}
      </span>
      <ColorTrigger {...trigger} label={label} hex={pickerHex(value)} />
    </div>
  );
}

/** A colour of an effect. Its picker opens below the row the colour is in. */
export function FxColor({ label, value, disabled = false, onChange }: FxColorProps) {
  const { t } = useTranslation("common");
  const { effectName, settle } = useFxPage();
  const picker = useColorPicker(disabled);
  const fieldRef = useRef<HTMLDivElement>(null);
  return (
    <>
      <FxColorField ref={fieldRef} label={label} value={value} trigger={picker.triggerProps()} />
      {picker.open ? (
        <ColorInspector
          {...picker.inspectorProps}
          title={effectName ? t("colorPicker.fieldTitle", { context: effectName, label }) : label}
          value={pickerHex(value)}
          dockTo={fieldRef}
          onChange={(hex) => {
            const rgb = massFxHexToRgb(hex);
            if (rgb) {
              onChange(rgb);
            }
          }}
          onCommit={settle}
        />
      ) : null}
    </>
  );
}

export function FxBlendMode({
  label,
  value,
  onChange,
}: {
  label: string;
  value: MassFxBlendMode;
  onChange: (value: MassFxBlendMode) => void;
}) {
  const { t } = useTranslation("tools");
  return (
    <ToolSelectField
      label={label}
      value={value}
      options={MASS_FX_BLEND_MODES.map((mode) => ({
        value: mode,
        label: t(`massFx.blendModes.${mode}`),
      }))}
      onChange={(next) => onChange(next as MassFxBlendMode)}
      menuClassName="tm-fx-menu"
    />
  );
}

/** A group of rows under a small heading, like "Structure" or "Quality" in the dialog. */
export function FxGroup({
  title,
  children,
  wide = false,
}: {
  title: string;
  children: ReactNode;
  wide?: boolean;
}) {
  return (
    <fieldset className={`tm-fx-group${wide ? " is-wide" : ""}`}>
      <legend>{title}</legend>
      <div className="tm-fx-group-body">{children}</div>
    </fieldset>
  );
}

const CONTOUR_SIDE = 44;

/** The curve of a contour, drawn through its points the way the engine reads them. */
export function ContourThumb({ contour }: { contour: MassFxContour }) {
  const points = [...massFxContourPoints(contour)].sort((a, b) => a.x - b.x);
  const scale = (CONTOUR_SIDE - 4) / 255;
  const path = points
    .map((point, index) => {
      const x = 2 + point.x * scale;
      const y = CONTOUR_SIDE - 2 - point.y * scale;
      return `${index === 0 ? "M" : "L"}${x.toFixed(1)} ${y.toFixed(1)}`;
    })
    .join(" ");
  return (
    <svg
      className="tm-fx-contour-thumb"
      viewBox={`0 0 ${CONTOUR_SIDE} ${CONTOUR_SIDE}`}
      width={CONTOUR_SIDE}
      height={CONTOUR_SIDE}
      aria-hidden="true"
    >
      <path d={path} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
    </svg>
  );
}

type FxContourProps = {
  label: string;
  value: MassFxContour;
  antiAliased: boolean;
  onChange: (value: MassFxContour) => void;
  onAntiAliasedChange: (value: boolean) => void;
};

export function FxContour({
  label,
  value,
  antiAliased,
  onChange,
  onAntiAliasedChange,
}: FxContourProps) {
  const { t } = useTranslation("tools");
  const presets: MassFxContourPreset[] = [...MASS_FX_CONTOUR_PRESETS, "custom"];
  const points = value.preset === "custom" ? massFxContourPoints(value) : [];
  const setPoint = (index: number, patch: Partial<(typeof points)[number]>): void => {
    onChange({
      preset: "custom",
      points: points.map((point, position) => (position === index ? { ...point, ...patch } : point)),
    });
  };
  return (
    <div className="tm-fx-contour">
      <div className="tm-fx-contour-row">
        <ContourThumb contour={value} />
        <ToolSelectField
          label={label}
          value={value.preset}
          options={presets.map((preset) => ({
            value: preset,
            label: t(`massFx.contours.${preset}`),
          }))}
          onChange={(next) => {
            const preset = next as MassFxContourPreset;
            onChange({
              preset,
              // A custom contour starts from the curve that was showing.
              points: preset === "custom" ? massFxContourPoints(value).map((p) => ({ ...p })) : [],
            });
          }}
          menuClassName="tm-fx-menu"
        />
      </div>
      <ToolCheckboxField
        label={t("massFx.fields.antiAliased")}
        checked={antiAliased}
        onChange={onAntiAliasedChange}
      />
      {value.preset === "custom" ? (
        <div className="tm-fx-stops" role="group" aria-label={t("massFx.fields.contourPoints")}>
          {points.map((point, index) => (
            <div className="tm-fx-stop" key={index}>
              <FxSlider
                label={t("massFx.fields.contourInput")}
                value={point.x}
                min={0}
                max={255}
                defaultValue={defaultMassFxContourPoint(points, index).x}
                onChange={(x) => setPoint(index, { x })}
              />
              <FxSlider
                label={t("massFx.fields.contourOutput")}
                value={point.y}
                min={0}
                max={255}
                defaultValue={defaultMassFxContourPoint(points, index).y}
                onChange={(y) => setPoint(index, { y })}
              />
              <ToolCheckboxField
                label={t("massFx.fields.contourCorner")}
                checked={point.corner}
                onChange={(corner) => setPoint(index, { corner })}
              />
              <button
                type="button"
                className="tm-btn tm-btn-ghost tm-btn--sm tm-fx-icon-btn"
                aria-label={t("massFx.removeStop")}
                title={t("massFx.removeStop")}
                disabled={points.length <= 2}
                onClick={() =>
                  onChange({
                    preset: "custom",
                    points: points.filter((_, position) => position !== index),
                  })
                }
              >
                <Trash2 size={14} aria-hidden="true" />
              </button>
            </div>
          ))}
          <button
            type="button"
            className="tm-btn tm-btn-ghost tm-btn--sm"
            onClick={() => onChange({ preset: "custom", points: addMassFxContourPoint(points) })}
          >
            <Plus size={14} aria-hidden="true" /> {t("massFx.addPoint")}
          </button>
        </div>
      ) : null}
    </div>
  );
}

/** Most stops a gradient of this tool holds; Photoshop's editor is practical to about this many. */
const MAX_GRADIENT_STOPS = 16;

function sortedByLocation<T extends { location: number }>(stops: T[]): T[] {
  return [...stops].sort((a, b) => a.location - b.location);
}

type FxGradientProps = {
  value: MassFxGradient;
  /** The gradient the effect starts with. */
  defaults: Readonly<MassFxGradient>;
  onChange: (value: MassFxGradient) => void;
};

/** The Gradient Editor: colour stops, opacity stops, their midpoints and the smoothness. */
export function FxGradient({ value, defaults, onChange }: FxGradientProps) {
  const { t } = useTranslation("tools");
  const { effectName, settle } = useFxPage();
  const picker = useColorPicker();
  // Undo can take the stop away that is being edited.
  const openStop =
    picker.open && typeof picker.target === "number" && picker.target < value.colorStops.length
      ? picker.target
      : -1;
  const lostStop = picker.open && openStop < 0;
  const { hide } = picker;
  useEffect(() => {
    if (lostStop) {
      hide();
    }
  }, [hide, lostStop]);
  const colorStopDefault = (index: number) =>
    defaultMassFxGradientStop(value.colorStops.length, index, defaults);
  const opacityStopDefault = (index: number) =>
    defaultMassFxGradientStop(value.opacityStops.length, index, defaults);
  const setColorStop = (index: number, patch: Partial<MassFxColorStop>): void => {
    onChange({
      ...value,
      colorStops: value.colorStops.map((stop, position) =>
        position === index ? { ...stop, ...patch } : stop,
      ),
    });
  };
  const setOpacityStop = (index: number, patch: Partial<MassFxOpacityStop>): void => {
    onChange({
      ...value,
      opacityStops: value.opacityStops.map((stop, position) =>
        position === index ? { ...stop, ...patch } : stop,
      ),
    });
  };
  const addColorStop = (): void => {
    const last = value.colorStops[value.colorStops.length - 1];
    const stop: MassFxColorStop = {
      location: 50,
      midpoint: 50,
      color: last ? [...last.color] : [128, 128, 128],
    };
    const colorStops = sortedByLocation([...value.colorStops, stop]);
    onChange({ ...value, colorStops });
    // The picker stays with its stop when the new one goes in before it.
    const edited = value.colorStops[openStop];
    if (edited) {
      picker.retarget(colorStops.indexOf(edited));
    }
  };
  const removeColorStop = (index: number): void => {
    onChange({
      ...value,
      colorStops: value.colorStops.filter((_, position) => position !== index),
    });
    if (index === openStop) {
      picker.hide();
    } else if (index < openStop) {
      picker.retarget(openStop - 1);
    }
  };
  const addOpacityStop = (): void => {
    const stop: MassFxOpacityStop = { location: 50, midpoint: 50, opacity: 100 };
    onChange({ ...value, opacityStops: sortedByLocation([...value.opacityStops, stop]) });
  };
  return (
    <div className="tm-fx-gradient">
      <div
        className="tm-fx-gradient-bar"
        style={{ background: massFxGradientCss(value) }}
        role="img"
        aria-label={t("massFx.fields.gradient")}
      />
      <div className="tm-fx-stops" role="group" aria-label={t("massFx.fields.colorStops")}>
        <span className="tm-fx-stops-title">{t("massFx.fields.colorStops")}</span>
        {/* One list, so that the open picker moves to another stop instead of starting anew. */}
        {value.colorStops.flatMap((stop, index) => [
          <div className="tm-fx-stop" key={index}>
            <FxColorField
              label={t("massFx.fields.color")}
              value={stop.color}
              trigger={picker.triggerProps(index)}
            />
            <FxSlider
              label={t("massFx.fields.location")}
              value={stop.location}
              min={0}
              max={100}
              unit="percent"
              defaultValue={colorStopDefault(index).location}
              onChange={(location) => setColorStop(index, { location })}
            />
            <FxSlider
              label={t("massFx.fields.midpoint")}
              value={stop.midpoint}
              min={5}
              max={95}
              unit="percent"
              defaultValue={colorStopDefault(index).midpoint}
              // The midpoint lies between a stop and the one before it; the first has none.
              disabled={index === 0}
              onChange={(midpoint) => setColorStop(index, { midpoint })}
            />
            <button
              type="button"
              className="tm-btn tm-btn-ghost tm-btn--sm tm-fx-icon-btn"
              aria-label={t("massFx.removeStop")}
              title={t("massFx.removeStop")}
              disabled={value.colorStops.length <= 2}
              onClick={() => removeColorStop(index)}
            >
              <Trash2 size={14} aria-hidden="true" />
            </button>
          </div>,
          index === openStop ? (
            <ColorInspector
              key="picker"
              {...picker.inspectorProps}
              title={t("common:colorPicker.stopTitle", {
                context: effectName,
                number: index + 1,
              })}
              value={pickerHex(stop.color)}
              gradient={{
                stops: value.colorStops.map(({ color, location }) => ({
                  color: pickerHex(color),
                  location,
                })),
                selected: index,
                onSelect: picker.retarget,
              }}
              onChange={(hex) => {
                const color = massFxHexToRgb(hex);
                if (color) {
                  setColorStop(index, { color });
                }
              }}
              onCommit={settle}
            />
          ) : null,
        ])}
        <button
          type="button"
          className="tm-btn tm-btn-ghost tm-btn--sm"
          disabled={value.colorStops.length >= MAX_GRADIENT_STOPS}
          onClick={addColorStop}
        >
          <Plus size={14} aria-hidden="true" /> {t("massFx.addStop")}
        </button>
      </div>
      <div className="tm-fx-stops" role="group" aria-label={t("massFx.fields.opacityStops")}>
        <span className="tm-fx-stops-title">{t("massFx.fields.opacityStops")}</span>
        {value.opacityStops.map((stop, index) => (
          <div className="tm-fx-stop" key={index}>
            <FxSlider
              label={t("massFx.fields.opacity")}
              value={stop.opacity}
              min={0}
              max={100}
              unit="percent"
              defaultValue={opacityStopDefault(index).opacity}
              onChange={(opacity) => setOpacityStop(index, { opacity })}
            />
            <FxSlider
              label={t("massFx.fields.location")}
              value={stop.location}
              min={0}
              max={100}
              unit="percent"
              defaultValue={opacityStopDefault(index).location}
              onChange={(location) => setOpacityStop(index, { location })}
            />
            <FxSlider
              label={t("massFx.fields.midpoint")}
              value={stop.midpoint}
              min={5}
              max={95}
              unit="percent"
              defaultValue={opacityStopDefault(index).midpoint}
              disabled={index === 0}
              onChange={(midpoint) => setOpacityStop(index, { midpoint })}
            />
            <button
              type="button"
              className="tm-btn tm-btn-ghost tm-btn--sm tm-fx-icon-btn"
              aria-label={t("massFx.removeStop")}
              title={t("massFx.removeStop")}
              disabled={value.opacityStops.length <= 2}
              onClick={() =>
                onChange({
                  ...value,
                  opacityStops: value.opacityStops.filter((_, position) => position !== index),
                })
              }
            >
              <Trash2 size={14} aria-hidden="true" />
            </button>
          </div>
        ))}
        <button
          type="button"
          className="tm-btn tm-btn-ghost tm-btn--sm"
          disabled={value.opacityStops.length >= MAX_GRADIENT_STOPS}
          onClick={addOpacityStop}
        >
          <Plus size={14} aria-hidden="true" /> {t("massFx.addStop")}
        </button>
      </div>
      <FxSlider
        label={t("massFx.fields.smoothness")}
        value={value.smoothness}
        min={0}
        max={100}
        unit="percent"
        defaultValue={defaults.smoothness}
        onChange={(smoothness) => onChange({ ...value, smoothness })}
      />
    </div>
  );
}

const GRADIENT_METHODS: readonly MassFxGradientMethod[] = [
  "perceptual",
  "linear",
  "classic",
  "smooth",
  "stripes",
];

export function FxGradientMethod({
  value,
  onChange,
}: {
  value: MassFxGradientMethod;
  onChange: (value: MassFxGradientMethod) => void;
}) {
  const { t } = useTranslation("tools");
  return (
    <ToolSelectField
      label={t("massFx.fields.method")}
      value={value}
      options={GRADIENT_METHODS.map((method) => ({
        value: method,
        label: t(`massFx.gradientMethods.${method}`),
      }))}
      onChange={(next) => onChange(next as MassFxGradientMethod)}
      menuClassName="tm-fx-menu"
    />
  );
}

const GRADIENT_STYLES: readonly MassFxGradientStyle[] = [
  "linear",
  "radial",
  "angle",
  "reflected",
  "diamond",
];

type FxGradientFillProps = {
  value: MassFxGradientFill;
  /** The fill the effect starts with. */
  defaults: Readonly<MassFxGradientFill>;
  /** A stroke can also run its ramp across its own width (Shape Burst). */
  allowShapeBurst?: boolean;
  onChange: (value: MassFxGradientFill) => void;
};

/** A gradient as an overlay or a stroke lays it out: the ramp plus style, angle and scale. */
export function FxGradientFill({
  value,
  defaults,
  allowShapeBurst = false,
  onChange,
}: FxGradientFillProps) {
  const { t } = useTranslation("tools");
  const styles: MassFxGradientStyle[] = allowShapeBurst
    ? [...GRADIENT_STYLES, "shapeBurst"]
    : [...GRADIENT_STYLES];
  return (
    <>
      <FxGradient
        value={value.gradient}
        defaults={defaults.gradient}
        onChange={(gradient) => onChange({ ...value, gradient })}
      />
      <FxGradientMethod value={value.method} onChange={(method) => onChange({ ...value, method })} />
      <ToolSelectField
        label={t("massFx.fields.style")}
        value={value.style}
        options={styles.map((style) => ({
          value: style,
          label: t(`massFx.gradientStyles.${style}`),
        }))}
        onChange={(next) => onChange({ ...value, style: next as MassFxGradientStyle })}
        menuClassName="tm-fx-menu"
      />
      <FxSlider
        label={t("massFx.fields.angle")}
        value={value.angle}
        min={-180}
        max={180}
        unit="degrees"
        defaultValue={defaults.angle}
        onChange={(angle) => onChange({ ...value, angle })}
      />
      <FxSlider
        label={t("massFx.fields.scale")}
        value={value.scale}
        min={10}
        max={150}
        unit="percent"
        defaultValue={defaults.scale}
        onChange={(scale) => onChange({ ...value, scale })}
      />
      <FxSlider
        label={t("massFx.fields.offsetX")}
        value={value.offsetX}
        min={-100}
        max={100}
        unit="percent"
        defaultValue={defaults.offsetX}
        onChange={(offsetX) => onChange({ ...value, offsetX })}
      />
      <FxSlider
        label={t("massFx.fields.offsetY")}
        value={value.offsetY}
        min={-100}
        max={100}
        unit="percent"
        defaultValue={defaults.offsetY}
        onChange={(offsetY) => onChange({ ...value, offsetY })}
      />
      <ToolCheckboxField
        label={t("massFx.fields.reverse")}
        checked={value.reverse}
        onChange={(reverse) => onChange({ ...value, reverse })}
      />
      <ToolCheckboxField
        label={t("massFx.fields.dither")}
        checked={value.dither}
        onChange={(dither) => onChange({ ...value, dither })}
      />
      <ToolCheckboxField
        label={t("massFx.fields.alignWithLayer")}
        checked={value.alignWithLayer}
        onChange={(alignWithLayer) => onChange({ ...value, alignWithLayer })}
      />
    </>
  );
}

type FxPatternFillProps = {
  value: MassFxPatternFill;
  /** The fill the effect starts with. */
  defaults: Readonly<MassFxPatternFill>;
  onChange: (value: MassFxPatternFill) => void;
};

/** A pattern as an overlay, a stroke or a bevel texture tiles it. */
export function FxPatternFill({ value, defaults, onChange }: FxPatternFillProps) {
  const { t } = useTranslation("tools");
  const { patternOffsetPx } = FX_LIMITS[useFxTool()];
  return (
    <>
      <PatternPicker value={value} onChange={onChange} />
      <FxSlider
        label={t("massFx.fields.angle")}
        value={value.angle}
        min={-180}
        max={180}
        unit="degrees"
        defaultValue={defaults.angle}
        onChange={(angle) => onChange({ ...value, angle })}
      />
      <FxSlider
        label={t("massFx.fields.scale")}
        value={value.scale}
        min={1}
        max={1000}
        sliderMax={400}
        unit="percent"
        defaultValue={defaults.scale}
        onChange={(scale) => onChange({ ...value, scale })}
      />
      <FxSlider
        label={t("massFx.fields.offsetX")}
        value={value.offsetX}
        min={-patternOffsetPx}
        max={patternOffsetPx}
        unit="px"
        defaultValue={defaults.offsetX}
        onChange={(offsetX) => onChange({ ...value, offsetX })}
      />
      <FxSlider
        label={t("massFx.fields.offsetY")}
        value={value.offsetY}
        min={-patternOffsetPx}
        max={patternOffsetPx}
        unit="px"
        defaultValue={defaults.offsetY}
        onChange={(offsetY) => onChange({ ...value, offsetY })}
      />
      <ToolCheckboxField
        label={t("massFx.fields.linkWithLayer")}
        checked={value.linkWithLayer}
        onChange={(linkWithLayer) => onChange({ ...value, linkWithLayer })}
      />
      <button
        type="button"
        className="tm-btn tm-btn-ghost tm-btn--sm tm-fx-snap"
        disabled={value.offsetX === 0 && value.offsetY === 0}
        onClick={() => onChange({ ...value, offsetX: 0, offsetY: 0 })}
      >
        {t("massFx.fields.snapToOrigin")}
      </button>
    </>
  );
}
