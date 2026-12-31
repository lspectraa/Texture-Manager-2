import { useTranslation } from "react-i18next";
import { ColorInspector } from "../colorPicker/ColorInspector";
import { useColorPicker } from "../colorPicker/useColorPicker";

export type TintTarget = "primary" | "secondary" | "glow";

export const TINT_TARGETS: readonly TintTarget[] = ["primary", "secondary", "glow"];

/** Deduped (first occurrence) from design reference; default tints are white via state, not index 0. */
const ICON_EDITOR_PALETTE: readonly string[] = [
  "#7DFF00",
  "#00FF00",
  "#00FF7D",
  "#00FFFF",
  "#00C8FF",
  "#007DFF",
  "#0000FF",
  "#7D00FF",
  "#B900FF",
  "#FF00FF",
  "#FF007D",
  "#FF0000",
  "#FF4B00",
  "#FF7D00",
  "#FFB900",
  "#FFFF00",
  "#FFFFFF",
  "#AFAFAF",
  "#5A5A5A",
  "#000000",
  "#7D7D00",
  "#649600",
  "#4BAF00",
  "#009600",
  "#00AF4B",
  "#009664",
  "#007D7D",
  "#006496",
  "#004BAF",
  "#000096",
  "#640096",
  "#7D007D",
  "#960064",
  "#AF004B",
  "#960000",
  "#963200",
  "#AF4B00",
  "#966400",
  "#FF7D7D",
  "#7DFFAF",
  "#7D7DFF",
];

type IconEditorColorControlsProps = {
  tints: Readonly<Record<TintTarget, string>>;
  target: TintTarget;
  onTarget: (target: TintTarget) => void;
  onTint: (target: TintTarget, color: string) => void;
};

/**
 * Tint target, palette and the Custom colour: Android's Colors sheet and the PC Colors tab. Like
 * the palette, a custom colour only tints the preview. It is not saved into the sheet, and it is
 * not an undo step.
 */
export function IconEditorColorControls({
  tints,
  target,
  onTarget,
  onTint,
}: IconEditorColorControlsProps) {
  const { t } = useTranslation(["iconEditor", "common"]);
  const picker = useColorPicker();
  const tint = tints[target];
  const isCustom = !ICON_EDITOR_PALETTE.includes(tint);
  return (
    <div className="tm-icon-editor-colors-scroll">
      <div
        className="tm-icon-editor-tint-targets"
        role="group"
        aria-label={t("viewport.colorsTargetsAria")}
      >
        {TINT_TARGETS.map((entry) => (
          <button
            key={entry}
            type="button"
            className={`menu-btn ${target === entry ? "active" : ""}`}
            onClick={() => onTarget(entry)}
          >
            {t(`roles.${entry}`)}
          </button>
        ))}
      </div>
      <div
        className="tm-icon-editor-palette"
        role="group"
        aria-label={t("viewport.colorsPaletteAria")}
      >
        {ICON_EDITOR_PALETTE.map((color) => (
          <button
            key={color}
            type="button"
            className={`tm-icon-editor-swatch ${tint === color ? "active" : ""}`}
            title={color}
            aria-label={color}
            style={{ background: color }}
            onClick={() => {
              onTint(target, color);
              picker.hide();
            }}
          />
        ))}
        <button
          {...picker.triggerProps()}
          className={`tm-icon-editor-custom${picker.open ? " is-open" : ""}${isCustom ? " is-custom" : ""}`}
          aria-label={t("common:colorPicker.customAria")}
        >
          <span className="tm-icon-editor-custom-dot" aria-hidden="true">
            {picker.open || isCustom ? <i style={{ background: tint }} /> : null}
          </span>
          {t("common:colorPicker.custom")}
        </button>
      </div>
      {picker.open ? (
        <ColorInspector
          {...picker.inspectorProps}
          target={target}
          title={t("common:colorPicker.customTitle", { target: t(`roles.${target}`) })}
          value={tint}
          compact
          onChange={(color) => onTint(target, color)}
        />
      ) : null}
    </div>
  );
}
