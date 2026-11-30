import { ChevronDown, ChevronUp } from "lucide-react";
import { useTranslation } from "react-i18next";
import { isMobileShell } from "../../utils/platform";

type GlassNumberInputProps = {
  value: number;
  min: number;
  max: number;
  onChange: (value: number) => void;
  step?: number;
  disabled?: boolean;
  "aria-label"?: string;
};

export function GlassNumberInput({
  value,
  min,
  max,
  onChange,
  step = 1,
  disabled = false,
  "aria-label": ariaLabel,
}: GlassNumberInputProps) {
  const { t } = useTranslation("common");
  const clamp = (next: number): number => Math.min(max, Math.max(min, next));
  const parse = (text: string): number => Number.parseInt(text, 10);

  if (!isMobileShell()) {
    // PC stepper A: transparent row, minus / value / plus wells (SPEC §6).
    return (
      <div className="tm-step">
        <button
          type="button"
          className="tm-step-btn"
          aria-label={t("decrease")}
          disabled={disabled || value <= min}
          onClick={() => onChange(clamp(value - step))}
        >
          −
        </button>
        <input
          className="tm-inp"
          type="number"
          min={min}
          max={max}
          step={step}
          value={value}
          disabled={disabled}
          aria-label={ariaLabel}
          onChange={(event) => {
            const next = parse(event.target.value);
            if (Number.isFinite(next)) {
              onChange(clamp(next));
            }
          }}
        />
        <button
          type="button"
          className="tm-step-btn"
          aria-label={t("increase")}
          disabled={disabled || value >= max}
          onClick={() => onChange(clamp(value + step))}
        >
          +
        </button>
      </div>
    );
  }

  return (
    <div className="tm-number-input-wrap">
      <input
        type="number"
        min={min}
        max={max}
        value={value}
        disabled={disabled}
        aria-label={ariaLabel}
        onChange={(event) => {
          const next = parse(event.target.value);
          if (Number.isFinite(next)) {
            onChange(clamp(next));
          }
        }}
      />
      <div className="tm-number-stepper" aria-hidden="true">
        <button
          type="button"
          className="tm-number-step-btn"
          tabIndex={-1}
          disabled={disabled}
          onClick={() => onChange(clamp(value + step))}
        >
          <ChevronUp size={11} />
        </button>
        <button
          type="button"
          className="tm-number-step-btn"
          tabIndex={-1}
          disabled={disabled}
          onClick={() => onChange(clamp(value - step))}
        >
          <ChevronDown size={11} />
        </button>
      </div>
    </div>
  );
}
