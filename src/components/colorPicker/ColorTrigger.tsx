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
  /** Set while the field stands for several things of different colours: the word to show. */
  mixed?: string;
};

/** The swatch of a colour field with its hex value. It opens and closes the picker. */
export function ColorTrigger({ label, hex, alpha, mixed, className = "", ...button }: ColorTriggerProps) {
  const { t } = useTranslation("common");
  const color =
    mixed ??
    (alpha === undefined ? hex : t("colorPicker.colorWithAlpha", { hex, alpha: alpha.toFixed(2) }));
  return (
    <button
      {...button}
      className={`tm-cp-trigger${mixed === undefined ? "" : " is-mixed"}${className ? ` ${className}` : ""}`}
      aria-label={t("colorPicker.triggerAria", { label, color })}
    >
      <span className="tm-cp-trigger-swatch" aria-hidden="true">
        <i
          style={
            mixed === undefined
              ? ({ "--cp-color": `rgba(${hexToRgbBytes(hex).join(",")},${alpha ?? 1})` } as CSSProperties)
              : undefined
          }
        />
      </span>
      <span className="tm-cp-trigger-hex">{mixed ?? hex}</span>
      <span className="tm-cp-trigger-caret" aria-hidden="true" />
    </button>
  );
}
