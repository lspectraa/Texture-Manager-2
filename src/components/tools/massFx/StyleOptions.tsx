import { useTranslation } from "react-i18next";
import {
  MASS_FX_SPRITE_TYPES,
  hasMassFxSpriteType,
  type MassFxOptions,
  type MassFxPixelArtMode,
  type MassFxSpriteType,
} from "../../../domain/massFx";
import { ToolCheckboxField, ToolSelectField } from "../layout";

const PIXEL_ART_MODES: readonly MassFxPixelArtMode[] = ["auto", "on", "off"];

type StyleOptionsProps = {
  options: MassFxOptions;
  onChange: (options: MassFxOptions) => void;
};

type SpriteTypeTogglesProps = StyleOptionsProps & {
  /** Leaves out the line under each toggle, for a narrow panel. */
  compact?: boolean;
  /** Names that differ from the Icon Editor's name of the layer. */
  labels?: Partial<Record<MassFxSpriteType, string>>;
};

/** One toggle per kind of sprite that can get the style, and a note when none does. */
export function SpriteTypeToggles({
  options,
  onChange,
  compact = false,
  labels,
}: SpriteTypeTogglesProps) {
  const { t } = useTranslation("tools");
  return (
    <>
      <div className={`tm-fx-sprites${compact ? " is-compact" : ""}`}>
        {MASS_FX_SPRITE_TYPES.map((type) => (
          <ToolCheckboxField
            key={type}
            label={labels?.[type] ?? t(`iconEditor:roles.${type}`)}
            hint={compact ? undefined : t(`massFx.spriteTypeHints.${type}`)}
            checked={options.spriteTypes[type]}
            onChange={(on) =>
              onChange({ ...options, spriteTypes: { ...options.spriteTypes, [type]: on } })
            }
          />
        ))}
      </div>
      {hasMassFxSpriteType(options) ? null : (
        <p className="tm-fx-sprites-none" role="status">
          {t("massFx.spriteTypesNone")}
        </p>
      )}
    </>
  );
}

/** How the style is fitted to a sheet: its quality, and icons drawn in square pixels. */
export function StyleFitFields({ options, onChange }: StyleOptionsProps) {
  const { t } = useTranslation("tools");
  return (
    <>
      <ToolCheckboxField
        label={t("massFx.scaleWithQuality")}
        hint={t("massFx.scaleWithQualityHint")}
        checked={options.scaleWithQuality}
        onChange={(scaleWithQuality) => onChange({ ...options, scaleWithQuality })}
      />
      <ToolSelectField
        label={t("massFx.pixelArt")}
        hint={t("massFx.pixelArtHint")}
        value={options.pixelArt}
        variant="segmented"
        options={PIXEL_ART_MODES.map((mode) => ({
          value: mode,
          label: t(`massFx.pixelArtModes.${mode}`),
        }))}
        onChange={(pixelArt) => onChange({ ...options, pixelArt: pixelArt as MassFxPixelArtMode })}
      />
    </>
  );
}
