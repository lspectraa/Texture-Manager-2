import type { CSSProperties, ReactNode } from "react";
import { useRangeDoubleReset } from "../../../hooks/useRangeDoubleReset";

type PillSliderProps = {
  label: ReactNode;
  value: number;
  min: number;
  max: number;
  step?: number;
  /** Text shown inside the pill (and as the accessible value). */
  valueText: string;
  disabled?: boolean;
  /**
   * Forever state (Particle Editor duration -1): the meter reads as complete
   * with the striped fill instead of 0%.
   */
  forever?: boolean;
  className?: string;
  onChange: (value: number) => void;
  /** Double-click / double-tap resets, matching the legacy range rows. */
  onReset?: () => void;
};

/**
 * Slider C — pill meter (SPEC §6, PC shell). A native range input sits
 * transparent over the meter, so keyboard, pointer and real min/max/step stay
 * native; the fill comes from `--p`.
 */
export function PillSlider({
  label,
  value,
  min,
  max,
  step = 1,
  valueText,
  disabled = false,
  forever = false,
  className,
  onChange,
  onReset,
}: PillSliderProps) {
  const reset = useRangeDoubleReset(onReset ?? (() => undefined));
  const safe = Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : min;
  const pct = max > min ? ((safe - min) / (max - min)) * 100 : 0;
  const style = { "--p": `${pct.toFixed(2)}%` } as CSSProperties;
  const classes = ["tm-sld-c"];
  if (disabled) classes.push("is-disabled");
  if (forever) classes.push("is-forever");
  if (className) classes.push(className);
  return (
    <label className={classes.join(" ")} style={style}>
      <span className="tm-sld-lab">{label}</span>
      <span className="tm-sld-val" aria-hidden="true">
        {valueText}
      </span>
      <span className="tm-meter">
        <i />
        <span className="tm-meter-badge" aria-hidden="true">
          {valueText}
        </span>
        <input
          type="range"
          min={min}
          max={max}
          step={step}
          value={safe}
          disabled={disabled}
          aria-valuetext={valueText}
          onChange={(event) => onChange(Number(event.currentTarget.value))}
          {...(onReset ? reset : {})}
        />
      </span>
    </label>
  );
}
