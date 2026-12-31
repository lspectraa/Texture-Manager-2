import type { ComponentPropsWithRef, CSSProperties } from "react";
import { useTranslation } from "react-i18next";
import { hexToRgbBytes } from "../../domain/color";

type ColorTriggerProps = ComponentPropsWithRef<"button"> & {
  /** What the colour is for. */
  label: string;
  /** `#RRGGBB`, uppercase. */
  hex: string;
  /** 0–1, for a colour that has an opacity. */
  alpha?: number;
};

/** The swatch of a colour field with its hex value. It opens and closes the picker. */
export function ColorTrigger({ label, hex, alpha, className = "", ...button }: ColorTriggerProps) {
  const { t } = useTranslation("common");
  const color =
    alpha === undefined
      ? hex
      : t("colorPicker.colorWithAlpha", { hex, alpha: alpha.toFixed(2) });
  return (
    <button
      {...button}
      className={`tm-cp-trigger${className ? ` ${className}` : ""}`}
      aria-label={t("colorPicker.triggerAria", { label, color })}
    >
      <span className="tm-cp-trigger-swatch" aria-hidden="true">
        <i
          style={
            { "--cp-color": `rgba(${hexToRgbBytes(hex).join(",")},${alpha ?? 1})` } as CSSProperties
          }
        />
      </span>
      <span className="tm-cp-trigger-hex">{hex}</span>
      <span className="tm-cp-trigger-caret" aria-hidden="true" />
    </button>
  );
}
