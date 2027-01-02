import { useRef } from "react";
import { useTranslation } from "react-i18next";
import {
  SHOWCASE_BACKGROUNDS,
  SHOWCASE_PRESETS,
  SHOWCASE_SECTIONS,
  SHOWCASE_TEXT_MAX,
  showcaseCounts,
  withShowcaseSection,
  type ShowcaseBackground,
  type ShowcaseOptions,
  type ShowcasePreset,
  type ShowcaseSummary,
} from "../../../domain/showcase";
import { ColorInspector } from "../../colorPicker/ColorInspector";
import { ColorTrigger } from "../../colorPicker/ColorTrigger";
import { useColorPicker } from "../../colorPicker/useColorPicker";
import { SegmentedControl, ToolCheckboxField, ToolSection, ToolSelectField, ToolTextField } from "../layout";

type ColorFieldProps = { label: string; value: string; onChange: (hex: string) => void };

/** A color with its label. The picker docks below the field. */
function ColorField({ label, value, onChange }: ColorFieldProps) {
  const picker = useColorPicker();
  const fieldRef = useRef<HTMLDivElement>(null);
  return (
    <>
      <div ref={fieldRef} className="tm-fld tm-fx-color">
        <span className="tm-fld-lab" aria-hidden="true">
          {label}
        </span>
        <ColorTrigger {...picker.triggerProps()} label={label} hex={value} />
      </div>
      {picker.open ? (
        <ColorInspector
          {...picker.inspectorProps}
          title={label}
          value={value}
          dockTo={fieldRef}
          onChange={(next) => onChange(next.toUpperCase())}
        />
      ) : null}
    </>
  );
}

type OptionSectionsProps = {
  options: ShowcaseOptions;
  onChange: (change: Partial<ShowcaseOptions>) => void;
  /** What the pack has. `null` while none is open. */
  summary: ShowcaseSummary | null;
  /** The blurred background was asked for, and the pack has none. */
  lacksPackBackground: boolean;
};

/** Everything that decides how the picture looks. Each change is drawn at once. */
export function OptionSections({ options, onChange, summary, lacksPackBackground }: OptionSectionsProps) {
  const { t } = useTranslation("tools");
  const { background, iconColors } = options;
  const counts = summary ? showcaseCounts(summary) : null;
  const setBackground = (change: Partial<ShowcaseOptions["background"]>): void =>
    onChange({ background: { ...background, ...change } });
  const setIconColors = (change: Partial<ShowcaseOptions["iconColors"]>): void =>
    onChange({ iconColors: { ...iconColors, ...change } });

  return (
    <>
      <ToolSection title={t("showcase.layout.title")} ornaments={false} className="tm-sc-sec">
        <div className="tm-fld">
          <SegmentedControl<ShowcasePreset>
            className="tm-sc-presets"
            aria-label={t("showcase.layout.title")}
            value={options.preset}
            options={SHOWCASE_PRESETS.map((preset) => ({
              value: preset,
              label: t(`showcase.layout.presets.${preset}`),
            }))}
            onChange={(preset) => onChange({ preset })}
          />
          <span className="tm-fld-hint">{t(`showcase.layout.hints.${options.preset}`)}</span>
        </div>
      </ToolSection>

      <ToolSection title={t("showcase.contents.title")} ornaments={false} className="tm-sc-sec">
        <div className="tm-sc-checks">
          {SHOWCASE_SECTIONS.map((section) => {
            const count = counts?.[section];
            const name = t(`showcase.sections.${section}`);
            return (
              <ToolCheckboxField
                key={section}
                label={count === undefined ? name : t("showcase.contents.count", { name, count })}
                checked={options.sections.includes(section)}
                // A pack without them has nothing to switch. The choice is kept for the next pack.
                disabled={count === 0}
                onChange={(on) => onChange({ sections: withShowcaseSection(options.sections, section, on) })}
              />
            );
          })}
        </div>
      </ToolSection>

      <ToolSection title={t("showcase.text.title")} ornaments={false} className="tm-sc-sec">
        <ToolTextField
          label={t("showcase.text.name")}
          value={options.title}
          maxLength={SHOWCASE_TEXT_MAX}
          onChange={(title) => onChange({ title })}
        />
        <ToolTextField
          label={t("showcase.text.byline")}
          value={options.byline}
          maxLength={SHOWCASE_TEXT_MAX}
          placeholder={t("showcase.text.bylineOf", { author: "…" })}
          onChange={(byline) => onChange({ byline })}
        />
        <ToolCheckboxField
          label={t("showcase.text.packImage")}
          hint={summary && !summary.hasPackImage ? t("showcase.text.noPackImage") : undefined}
          checked={options.packImage}
          disabled={summary !== null && !summary.hasPackImage}
          onChange={(packImage) => onChange({ packImage })}
        />
        <ToolCheckboxField
          label={t("showcase.text.watermark")}
          hint={t("showcase.text.watermarkHint", { text: t("showcase.watermark") })}
          checked={options.watermark}
          onChange={(watermark) => onChange({ watermark })}
        />
      </ToolSection>

      <ToolSection title={t("showcase.background.title")} ornaments={false} className="tm-sc-sec">
        <ToolSelectField
          variant="segmented"
          label={t("showcase.background.style")}
          value={background.kind}
          options={SHOWCASE_BACKGROUNDS.map((kind) => ({
            value: kind,
            label: t(`showcase.background.kinds.${kind}`),
          }))}
          onChange={(kind) => setBackground({ kind: kind as ShowcaseBackground })}
          hint={
            background.kind !== "pack"
              ? undefined
              : lacksPackBackground
                ? t("showcase.background.lacksPack")
                : t("showcase.background.packHint")
          }
        />
        {/* The pack's own background has no color, unless the gradient stands in for it. */}
        {background.kind === "pack" && !lacksPackBackground ? null : (
          <div className="tm-sc-colors">
            <ColorField
              label={t(background.kind === "solid" ? "showcase.background.color" : "showcase.background.top")}
              value={background.color}
              onChange={(color) => setBackground({ color })}
            />
            {background.kind === "solid" ? null : (
              <ColorField
                label={t("showcase.background.bottom")}
                value={background.colorTo}
                onChange={(colorTo) => setBackground({ colorTo })}
              />
            )}
          </div>
        )}
      </ToolSection>

      <ToolSection title={t("showcase.iconColors.title")} ornaments={false} className="tm-sc-sec">
        <div className="tm-sc-colors">
          <ColorField
            label={t("showcase.iconColors.primary")}
            value={iconColors.primary}
            onChange={(primary) => setIconColors({ primary })}
          />
          <ColorField
            label={t("showcase.iconColors.secondary")}
            value={iconColors.secondary}
            onChange={(secondary) => setIconColors({ secondary })}
          />
        </div>
        <ToolCheckboxField
          label={t("showcase.iconColors.glow")}
          hint={t("showcase.iconColors.glowHint")}
          checked={iconColors.glow}
          onChange={(glow) => setIconColors({ glow })}
        />
      </ToolSection>
    </>
  );
}
