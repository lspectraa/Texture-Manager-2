import { useTranslation } from "react-i18next";
import {
  FX_LIMITS,
  MASS_FX_EFFECT_DEFAULTS,
  MASS_FX_STYLE_DEFAULTS,
  type MassFxBevelStyle,
  type MassFxBlendMode,
  type MassFxBlendingOptions,
  type MassFxEffect,
  type MassFxEffectOf,
  type MassFxGlobalLight,
} from "../../../domain/massFx";
import { ToolCheckboxField, ToolSelectField } from "../layout";
import {
  FxBlendMode,
  FxColor,
  FxContour,
  FxGradient,
  FxGradientFill,
  FxGradientMethod,
  FxGroup,
  FxPatternFill,
  FxSlider,
} from "./FxControls";
import { lightMixed, useFxPage, useFxTool } from "./fxTool";

/**
 * Changes a row. `key` names what is being changed, so that dragging one slider is one undo
 * step.
 */
type Change<E> = (patch: Partial<E>, key: string) => void;

/** How far a distance slider reaches; the number field goes on to the engine's limit. */
const DISTANCE_SLIDER_MAX = 250;

type LightProps = {
  angle: number;
  /** The angle of its own that the effect starts with. */
  defaultAngle: number;
  useGlobalLight: boolean;
  globalLight: MassFxGlobalLight;
  onAngle: (angle: number) => void;
  onUseGlobalLight: (use: boolean) => void;
  onGlobalLight: (light: MassFxGlobalLight) => void;
};

/** Angle with "Use Global Light": with it on, the angle is the one every such effect shares. */
function LightAngle({
  angle,
  defaultAngle,
  useGlobalLight,
  globalLight,
  onAngle,
  onUseGlobalLight,
  onGlobalLight,
}: LightProps) {
  const { t } = useTranslation("tools");
  const page = useFxPage();
  return (
    <>
      <FxSlider
        label={t("massFx.fields.angle")}
        value={useGlobalLight ? globalLight.angle : angle}
        min={-180}
        max={180}
        unit="degrees"
        defaultValue={useGlobalLight ? MASS_FX_STYLE_DEFAULTS.globalLight.angle : defaultAngle}
        mixed={useGlobalLight ? lightMixed(globalLight.angle, page) : undefined}
        onChange={(next) =>
          useGlobalLight ? onGlobalLight({ ...globalLight, angle: next }) : onAngle(next)
        }
      />
      <ToolCheckboxField
        label={t("massFx.fields.useGlobalLight")}
        checked={useGlobalLight}
        onChange={onUseGlobalLight}
      />
    </>
  );
}

type Shared = {
  globalLight: MassFxGlobalLight;
  onGlobalLight: (light: MassFxGlobalLight) => void;
};

function ShadowEditor({
  effect,
  inner,
  onChange,
  globalLight,
  onGlobalLight,
}: {
  effect: MassFxEffectOf<"dropShadow"> | MassFxEffectOf<"innerShadow">;
  inner: boolean;
  onChange: Change<MassFxEffectOf<"dropShadow">>;
} & Shared) {
  const { t } = useTranslation("tools");
  const defaults = MASS_FX_EFFECT_DEFAULTS[effect.type];
  const limits = FX_LIMITS[useFxTool()];
  return (
    <>
      <FxGroup title={t("massFx.groups.structure")}>
        <FxBlendMode
          label={t("massFx.fields.blendMode")}
          value={effect.blendMode}
          onChange={(blendMode) => onChange({ blendMode }, "blendMode")}
        />
        <FxColor
          label={t("massFx.fields.color")}
          value={effect.color}
          onChange={(color) => onChange({ color }, "color")}
        />
        <FxSlider
          label={t("massFx.fields.opacity")}
          value={effect.opacity}
          min={0}
          max={100}
          unit="percent"
          defaultValue={defaults.opacity}
          onChange={(opacity) => onChange({ opacity }, "opacity")}
        />
        <LightAngle
          angle={effect.angle}
          defaultAngle={defaults.angle}
          useGlobalLight={effect.useGlobalLight}
          globalLight={globalLight}
          onAngle={(angle) => onChange({ angle }, "angle")}
          onUseGlobalLight={(useGlobalLight) => onChange({ useGlobalLight }, "useGlobalLight")}
          onGlobalLight={onGlobalLight}
        />
        <FxSlider
          label={t("massFx.fields.distance")}
          value={effect.distance}
          min={0}
          max={limits.distancePx}
          sliderMax={Math.min(DISTANCE_SLIDER_MAX, limits.distancePx)}
          unit="px"
          defaultValue={defaults.distance}
          onChange={(distance) => onChange({ distance }, "distance")}
        />
        <FxSlider
          label={inner ? t("massFx.fields.choke") : t("massFx.fields.spread")}
          value={effect.spread}
          min={0}
          max={100}
          unit="percent"
          defaultValue={defaults.spread}
          onChange={(spread) => onChange({ spread }, "spread")}
        />
        <FxSlider
          label={t("massFx.fields.size")}
          value={effect.size}
          min={0}
          max={limits.sizePx}
          unit="px"
          defaultValue={defaults.size}
          onChange={(size) => onChange({ size }, "size")}
        />
      </FxGroup>
      <FxGroup title={t("massFx.groups.quality")}>
        <FxContour
          label={t("massFx.fields.contour")}
          value={effect.contour}
          antiAliased={effect.antiAliased}
          onChange={(contour) => onChange({ contour }, "contour")}
          onAntiAliasedChange={(antiAliased) => onChange({ antiAliased }, "antiAliased")}
        />
        <FxSlider
          label={t("massFx.fields.noise")}
          value={effect.noise}
          min={0}
          max={100}
          unit="percent"
          defaultValue={defaults.noise}
          onChange={(noise) => onChange({ noise }, "noise")}
        />
        {inner ? null : (
          <ToolCheckboxField
            label={t("massFx.fields.layerKnocksOut")}
            checked={effect.layerKnocksOut}
            onChange={(layerKnocksOut) => onChange({ layerKnocksOut }, "layerKnocksOut")}
          />
        )}
      </FxGroup>
    </>
  );
}

function GlowEditor({
  effect,
  inner,
  onChange,
}: {
  effect: MassFxEffectOf<"outerGlow"> | MassFxEffectOf<"innerGlow">;
  inner: boolean;
  onChange: Change<MassFxEffectOf<"outerGlow">>;
}) {
  const { t } = useTranslation("tools");
  const defaults = MASS_FX_EFFECT_DEFAULTS[effect.type];
  const limits = FX_LIMITS[useFxTool()];
  return (
    <>
      <FxGroup title={t("massFx.groups.structure")}>
        <FxBlendMode
          label={t("massFx.fields.blendMode")}
          value={effect.blendMode}
          onChange={(blendMode) => onChange({ blendMode }, "blendMode")}
        />
        <FxSlider
          label={t("massFx.fields.opacity")}
          value={effect.opacity}
          min={0}
          max={100}
          unit="percent"
          defaultValue={defaults.opacity}
          onChange={(opacity) => onChange({ opacity }, "opacity")}
        />
        <FxSlider
          label={t("massFx.fields.noise")}
          value={effect.noise}
          min={0}
          max={100}
          unit="percent"
          defaultValue={defaults.noise}
          onChange={(noise) => onChange({ noise }, "noise")}
        />
        <ToolSelectField
          label={t("massFx.fields.fillType")}
          value={effect.fill}
          variant="segmented"
          options={[
            { value: "color", label: t("massFx.fillTypes.color") },
            { value: "gradient", label: t("massFx.fillTypes.gradient") },
          ]}
          onChange={(fill) => onChange({ fill: fill as "color" | "gradient" }, "fill")}
        />
        {effect.fill === "color" ? (
          <FxColor
            label={t("massFx.fields.color")}
            value={effect.color}
            onChange={(color) => onChange({ color }, "color")}
          />
        ) : (
          <FxGradientMethod
            value={effect.gradientMethod}
            onChange={(gradientMethod) => onChange({ gradientMethod }, "gradientMethod")}
          />
        )}
      </FxGroup>
      {effect.fill === "gradient" ? (
        <FxGroup title={t("massFx.groups.gradient")} wide>
          <FxGradient
            value={effect.gradient}
            defaults={defaults.gradient}
            onChange={(gradient) => onChange({ gradient }, "gradient")}
          />
        </FxGroup>
      ) : null}
      <FxGroup title={t("massFx.groups.elements")}>
        <ToolSelectField
          label={t("massFx.fields.technique")}
          value={effect.technique}
          variant="segmented"
          options={[
            { value: "softer", label: t("massFx.techniques.softer") },
            { value: "precise", label: t("massFx.techniques.precise") },
          ]}
          onChange={(technique) =>
            onChange({ technique: technique as "softer" | "precise" }, "technique")
          }
        />
        {inner ? (
          <ToolSelectField
            label={t("massFx.fields.source")}
            value={effect.source}
            variant="segmented"
            options={[
              { value: "center", label: t("massFx.sources.center") },
              { value: "edge", label: t("massFx.sources.edge") },
            ]}
            onChange={(source) => onChange({ source: source as "center" | "edge" }, "source")}
          />
        ) : null}
        <FxSlider
          label={inner ? t("massFx.fields.choke") : t("massFx.fields.spread")}
          value={effect.spread}
          min={0}
          max={100}
          unit="percent"
          defaultValue={defaults.spread}
          onChange={(spread) => onChange({ spread }, "spread")}
        />
        <FxSlider
          label={t("massFx.fields.size")}
          value={effect.size}
          min={0}
          max={limits.sizePx}
          unit="px"
          defaultValue={defaults.size}
          onChange={(size) => onChange({ size }, "size")}
        />
      </FxGroup>
      <FxGroup title={t("massFx.groups.quality")}>
        <FxContour
          label={t("massFx.fields.contour")}
          value={effect.contour}
          antiAliased={effect.antiAliased}
          onChange={(contour) => onChange({ contour }, "contour")}
          onAntiAliasedChange={(antiAliased) => onChange({ antiAliased }, "antiAliased")}
        />
        <FxSlider
          label={t("massFx.fields.range")}
          value={effect.range}
          min={1}
          max={100}
          unit="percent"
          defaultValue={defaults.range}
          onChange={(range) => onChange({ range }, "range")}
        />
        <FxSlider
          label={t("massFx.fields.jitter")}
          value={effect.jitter}
          min={0}
          max={100}
          unit="percent"
          disabled={effect.fill !== "gradient"}
          defaultValue={defaults.jitter}
          onChange={(jitter) => onChange({ jitter }, "jitter")}
        />
      </FxGroup>
    </>
  );
}

const BEVEL_STYLES: readonly MassFxBevelStyle[] = [
  "outerBevel",
  "innerBevel",
  "emboss",
  "pillowEmboss",
  "strokeEmboss",
];

function BevelEditor({
  effect,
  onChange,
  globalLight,
  onGlobalLight,
}: {
  effect: MassFxEffectOf<"bevelEmboss">;
  onChange: Change<MassFxEffectOf<"bevelEmboss">>;
} & Shared) {
  const { t } = useTranslation("tools");
  const defaults = MASS_FX_EFFECT_DEFAULTS[effect.type];
  const limits = FX_LIMITS[useFxTool()];
  const altitude = effect.useGlobalLight ? globalLight.altitude : effect.altitude;
  const page = useFxPage();
  return (
    <>
      <FxGroup title={t("massFx.groups.structure")}>
        <ToolSelectField
          label={t("massFx.fields.style")}
          value={effect.style}
          options={BEVEL_STYLES.map((style) => ({
            value: style,
            label: t(`massFx.bevelStyles.${style}`),
          }))}
          onChange={(style) => onChange({ style: style as MassFxBevelStyle }, "style")}
          menuClassName="tm-fx-menu"
        />
        <ToolSelectField
          label={t("massFx.fields.technique")}
          value={effect.technique}
          options={[
            { value: "smooth", label: t("massFx.techniques.smooth") },
            { value: "chiselHard", label: t("massFx.techniques.chiselHard") },
            { value: "chiselSoft", label: t("massFx.techniques.chiselSoft") },
          ]}
          onChange={(technique) =>
            onChange(
              { technique: technique as "smooth" | "chiselHard" | "chiselSoft" },
              "technique",
            )
          }
          menuClassName="tm-fx-menu"
        />
        <FxSlider
          label={t("massFx.fields.depth")}
          value={effect.depth}
          min={1}
          max={1000}
          unit="percent"
          defaultValue={defaults.depth}
          onChange={(depth) => onChange({ depth }, "depth")}
        />
        <ToolSelectField
          label={t("massFx.fields.direction")}
          value={effect.direction}
          variant="segmented"
          options={[
            { value: "up", label: t("massFx.directions.up") },
            { value: "down", label: t("massFx.directions.down") },
          ]}
          onChange={(direction) => onChange({ direction: direction as "up" | "down" }, "direction")}
        />
        <FxSlider
          label={t("massFx.fields.size")}
          value={effect.size}
          min={0}
          max={limits.sizePx}
          unit="px"
          defaultValue={defaults.size}
          onChange={(size) => onChange({ size }, "size")}
        />
        <FxSlider
          label={t("massFx.fields.soften")}
          value={effect.soften}
          min={0}
          max={16}
          unit="px"
          defaultValue={defaults.soften}
          onChange={(soften) => onChange({ soften }, "soften")}
        />
      </FxGroup>
      <FxGroup title={t("massFx.groups.shading")}>
        <LightAngle
          angle={effect.angle}
          defaultAngle={defaults.angle}
          useGlobalLight={effect.useGlobalLight}
          globalLight={globalLight}
          onAngle={(angle) => onChange({ angle }, "angle")}
          onUseGlobalLight={(useGlobalLight) => onChange({ useGlobalLight }, "useGlobalLight")}
          onGlobalLight={onGlobalLight}
        />
        <FxSlider
          label={t("massFx.fields.altitude")}
          value={altitude}
          min={0}
          max={90}
          unit="degrees"
          defaultValue={
            effect.useGlobalLight ? MASS_FX_STYLE_DEFAULTS.globalLight.altitude : defaults.altitude
          }
          mixed={effect.useGlobalLight ? lightMixed(globalLight.altitude, page) : undefined}
          onChange={(next) =>
            effect.useGlobalLight
              ? onGlobalLight({ ...globalLight, altitude: next })
              : onChange({ altitude: next }, "altitude")
          }
        />
        <FxContour
          label={t("massFx.fields.glossContour")}
          value={effect.glossContour}
          antiAliased={effect.glossAntiAliased}
          onChange={(glossContour) => onChange({ glossContour }, "glossContour")}
          onAntiAliasedChange={(glossAntiAliased) =>
            onChange({ glossAntiAliased }, "glossAntiAliased")
          }
        />
        <FxBlendMode
          label={t("massFx.fields.highlightMode")}
          value={effect.highlightMode}
          onChange={(highlightMode) => onChange({ highlightMode }, "highlightMode")}
        />
        <FxColor
          label={t("massFx.fields.highlightColor")}
          value={effect.highlightColor}
          onChange={(highlightColor) => onChange({ highlightColor }, "highlightColor")}
        />
        <FxSlider
          label={t("massFx.fields.highlightOpacity")}
          value={effect.highlightOpacity}
          min={0}
          max={100}
          unit="percent"
          defaultValue={defaults.highlightOpacity}
          onChange={(highlightOpacity) => onChange({ highlightOpacity }, "highlightOpacity")}
        />
        <FxBlendMode
          label={t("massFx.fields.shadowMode")}
          value={effect.shadowMode}
          onChange={(shadowMode) => onChange({ shadowMode }, "shadowMode")}
        />
        <FxColor
          label={t("massFx.fields.shadowColor")}
          value={effect.shadowColor}
          onChange={(shadowColor) => onChange({ shadowColor }, "shadowColor")}
        />
        <FxSlider
          label={t("massFx.fields.shadowOpacity")}
          value={effect.shadowOpacity}
          min={0}
          max={100}
          unit="percent"
          defaultValue={defaults.shadowOpacity}
          onChange={(shadowOpacity) => onChange({ shadowOpacity }, "shadowOpacity")}
        />
      </FxGroup>
      <FxGroup title={t("massFx.groups.contour")}>
        <ToolCheckboxField
          label={t("massFx.fields.contourEnabled")}
          checked={effect.contourEnabled}
          onChange={(contourEnabled) => onChange({ contourEnabled }, "contourEnabled")}
        />
        {effect.contourEnabled ? (
          <>
            <FxContour
              label={t("massFx.fields.contour")}
              value={effect.contour}
              antiAliased={effect.contourAntiAliased}
              onChange={(contour) => onChange({ contour }, "bevelContour")}
              onAntiAliasedChange={(contourAntiAliased) =>
                onChange({ contourAntiAliased }, "contourAntiAliased")
              }
            />
            <FxSlider
              label={t("massFx.fields.range")}
              value={effect.contourRange}
              min={1}
              max={100}
              unit="percent"
              defaultValue={defaults.contourRange}
              onChange={(contourRange) => onChange({ contourRange }, "contourRange")}
            />
          </>
        ) : null}
      </FxGroup>
      <FxGroup title={t("massFx.groups.texture")}>
        <ToolCheckboxField
          label={t("massFx.fields.textureEnabled")}
          checked={effect.textureEnabled}
          onChange={(textureEnabled) => onChange({ textureEnabled }, "textureEnabled")}
        />
        {effect.textureEnabled ? (
          <>
            <FxPatternFill
              value={effect.texture}
              defaults={defaults.texture}
              onChange={(texture) => onChange({ texture }, "texture")}
            />
            <FxSlider
              label={t("massFx.fields.depth")}
              value={effect.textureDepth}
              min={-1000}
              max={1000}
              unit="percent"
              defaultValue={defaults.textureDepth}
              onChange={(textureDepth) => onChange({ textureDepth }, "textureDepth")}
            />
            <ToolCheckboxField
              label={t("massFx.fields.invert")}
              checked={effect.textureInvert}
              onChange={(textureInvert) => onChange({ textureInvert }, "textureInvert")}
            />
          </>
        ) : null}
      </FxGroup>
    </>
  );
}

function SatinEditor({
  effect,
  onChange,
}: {
  effect: MassFxEffectOf<"satin">;
  onChange: Change<MassFxEffectOf<"satin">>;
}) {
  const { t } = useTranslation("tools");
  const defaults = MASS_FX_EFFECT_DEFAULTS[effect.type];
  const limits = FX_LIMITS[useFxTool()];
  return (
    <FxGroup title={t("massFx.groups.structure")}>
      <FxBlendMode
        label={t("massFx.fields.blendMode")}
        value={effect.blendMode}
        onChange={(blendMode) => onChange({ blendMode }, "blendMode")}
      />
      <FxColor
        label={t("massFx.fields.color")}
        value={effect.color}
        onChange={(color) => onChange({ color }, "color")}
      />
      <FxSlider
        label={t("massFx.fields.opacity")}
        value={effect.opacity}
        min={0}
        max={100}
        unit="percent"
        defaultValue={defaults.opacity}
        onChange={(opacity) => onChange({ opacity }, "opacity")}
      />
      <FxSlider
        label={t("massFx.fields.angle")}
        value={effect.angle}
        min={-180}
        max={180}
        unit="degrees"
        defaultValue={defaults.angle}
        onChange={(angle) => onChange({ angle }, "angle")}
      />
      <FxSlider
        label={t("massFx.fields.distance")}
        value={effect.distance}
        min={1}
        max={limits.sizePx}
        unit="px"
        defaultValue={defaults.distance}
        onChange={(distance) => onChange({ distance }, "distance")}
      />
      <FxSlider
        label={t("massFx.fields.size")}
        value={effect.size}
        min={0}
        max={limits.sizePx}
        unit="px"
        defaultValue={defaults.size}
        onChange={(size) => onChange({ size }, "size")}
      />
      <FxContour
        label={t("massFx.fields.contour")}
        value={effect.contour}
        antiAliased={effect.antiAliased}
        onChange={(contour) => onChange({ contour }, "contour")}
        onAntiAliasedChange={(antiAliased) => onChange({ antiAliased }, "antiAliased")}
      />
      <ToolCheckboxField
        label={t("massFx.fields.invert")}
        checked={effect.invert}
        onChange={(invert) => onChange({ invert }, "invert")}
      />
    </FxGroup>
  );
}

function StrokeEditor({
  effect,
  onChange,
}: {
  effect: MassFxEffectOf<"stroke">;
  onChange: Change<MassFxEffectOf<"stroke">>;
}) {
  const { t } = useTranslation("tools");
  const defaults = MASS_FX_EFFECT_DEFAULTS[effect.type];
  const limits = FX_LIMITS[useFxTool()];
  return (
    <>
      <FxGroup title={t("massFx.groups.structure")}>
        <FxSlider
          label={t("massFx.fields.size")}
          value={effect.size}
          min={1}
          max={limits.sizePx}
          unit="px"
          defaultValue={defaults.size}
          onChange={(size) => onChange({ size }, "size")}
        />
        <ToolSelectField
          label={t("massFx.fields.position")}
          value={effect.position}
          variant="segmented"
          options={[
            { value: "outside", label: t("massFx.positions.outside") },
            { value: "inside", label: t("massFx.positions.inside") },
            { value: "center", label: t("massFx.positions.center") },
          ]}
          onChange={(position) =>
            onChange({ position: position as "outside" | "inside" | "center" }, "position")
          }
        />
        <FxBlendMode
          label={t("massFx.fields.blendMode")}
          value={effect.blendMode}
          onChange={(blendMode) => onChange({ blendMode }, "blendMode")}
        />
        <FxSlider
          label={t("massFx.fields.opacity")}
          value={effect.opacity}
          min={0}
          max={100}
          unit="percent"
          defaultValue={defaults.opacity}
          onChange={(opacity) => onChange({ opacity }, "opacity")}
        />
        <ToolCheckboxField
          label={t("massFx.fields.overprint")}
          checked={effect.overprint}
          onChange={(overprint) => onChange({ overprint }, "overprint")}
        />
      </FxGroup>
      <FxGroup title={t("massFx.groups.fill")} wide={effect.fillType === "gradient"}>
        <ToolSelectField
          label={t("massFx.fields.fillType")}
          value={effect.fillType}
          variant="segmented"
          options={[
            { value: "color", label: t("massFx.fillTypes.color") },
            { value: "gradient", label: t("massFx.fillTypes.gradient") },
            { value: "pattern", label: t("massFx.fillTypes.pattern") },
          ]}
          onChange={(fillType) =>
            onChange({ fillType: fillType as "color" | "gradient" | "pattern" }, "fillType")
          }
        />
        {effect.fillType === "color" ? (
          <FxColor
            label={t("massFx.fields.color")}
            value={effect.color}
            onChange={(color) => onChange({ color }, "color")}
          />
        ) : null}
        {effect.fillType === "gradient" ? (
          <FxGradientFill
            value={effect.gradient}
            defaults={defaults.gradient}
            allowShapeBurst
            onChange={(gradient) => onChange({ gradient }, "gradient")}
          />
        ) : null}
        {effect.fillType === "pattern" ? (
          <FxPatternFill
            value={effect.pattern}
            defaults={defaults.pattern}
            onChange={(pattern) => onChange({ pattern }, "pattern")}
          />
        ) : null}
      </FxGroup>
    </>
  );
}

function OverlayHead({
  blendMode,
  opacity,
  defaultOpacity,
  onChange,
}: {
  blendMode: MassFxBlendMode;
  opacity: number;
  defaultOpacity: number;
  onChange: (patch: { blendMode?: MassFxBlendMode; opacity?: number }, key: string) => void;
}) {
  const { t } = useTranslation("tools");
  return (
    <>
      <FxBlendMode
        label={t("massFx.fields.blendMode")}
        value={blendMode}
        onChange={(next) => onChange({ blendMode: next }, "blendMode")}
      />
      <FxSlider
        label={t("massFx.fields.opacity")}
        value={opacity}
        min={0}
        max={100}
        unit="percent"
        defaultValue={defaultOpacity}
        onChange={(next) => onChange({ opacity: next }, "opacity")}
      />
    </>
  );
}

type EffectEditorProps = {
  effect: MassFxEffect;
  onChange: (patch: Partial<MassFxEffect>, key: string) => void;
} & Shared;

/** The controls of one row of the effect list, laid out like its page of the Layer Style dialog. */
export function EffectEditor({ effect, onChange, globalLight, onGlobalLight }: EffectEditorProps) {
  const { t } = useTranslation("tools");
  // Every editor below changes only fields of the row it was given.
  const change = onChange as (patch: object, key: string) => void;
  switch (effect.type) {
    case "dropShadow":
    case "innerShadow":
      return (
        <ShadowEditor
          effect={effect}
          inner={effect.type === "innerShadow"}
          onChange={change}
          globalLight={globalLight}
          onGlobalLight={onGlobalLight}
        />
      );
    case "outerGlow":
    case "innerGlow":
      return <GlowEditor effect={effect} inner={effect.type === "innerGlow"} onChange={change} />;
    case "bevelEmboss":
      return (
        <BevelEditor
          effect={effect}
          onChange={change}
          globalLight={globalLight}
          onGlobalLight={onGlobalLight}
        />
      );
    case "satin":
      return <SatinEditor effect={effect} onChange={change} />;
    case "stroke":
      return <StrokeEditor effect={effect} onChange={change} />;
    case "colorOverlay":
      return (
        <FxGroup title={t("massFx.groups.fill")}>
          <OverlayHead
            blendMode={effect.blendMode}
            opacity={effect.opacity}
            defaultOpacity={MASS_FX_EFFECT_DEFAULTS[effect.type].opacity}
            onChange={change}
          />
          <FxColor
            label={t("massFx.fields.color")}
            value={effect.color}
            onChange={(color) => onChange({ color }, "color")}
          />
        </FxGroup>
      );
    case "gradientOverlay":
      return (
        <FxGroup title={t("massFx.groups.gradient")} wide>
          <OverlayHead
            blendMode={effect.blendMode}
            opacity={effect.opacity}
            defaultOpacity={MASS_FX_EFFECT_DEFAULTS[effect.type].opacity}
            onChange={change}
          />
          <FxGradientFill
            value={effect.fill}
            defaults={MASS_FX_EFFECT_DEFAULTS[effect.type].fill}
            onChange={(fill) => onChange({ fill }, "fill")}
          />
        </FxGroup>
      );
    case "patternOverlay":
      return (
        <FxGroup title={t("massFx.groups.pattern")}>
          <OverlayHead
            blendMode={effect.blendMode}
            opacity={effect.opacity}
            defaultOpacity={MASS_FX_EFFECT_DEFAULTS[effect.type].opacity}
            onChange={change}
          />
          <FxPatternFill
            value={effect.fill}
            defaults={MASS_FX_EFFECT_DEFAULTS[effect.type].fill}
            onChange={(fill) => onChange({ fill }, "fill")}
          />
        </FxGroup>
      );
    default: {
      const _exhaustive: never = effect;
      void _exhaustive;
      return null;
    }
  }
}

type BlendingEditorProps = {
  blending: MassFxBlendingOptions;
  onChange: (patch: Partial<MassFxBlendingOptions>, key: string) => void;
} & Shared;

/** The Blending Options page: general and advanced blending, and the global light. */
export function BlendingEditor({
  blending,
  onChange,
  globalLight,
  onGlobalLight,
}: BlendingEditorProps) {
  const { t } = useTranslation("tools");
  const page = useFxPage();
  const setChannel = (channel: "r" | "g" | "b", on: boolean): void =>
    onChange({ channels: { ...blending.channels, [channel]: on } }, `channel-${channel}`);
  return (
    <>
      <FxGroup title={t("massFx.groups.generalBlending")}>
        <FxBlendMode
          label={t("massFx.fields.blendMode")}
          value={blending.blendMode}
          onChange={(blendMode) => onChange({ blendMode }, "blendMode")}
        />
        <FxSlider
          label={t("massFx.fields.opacity")}
          value={blending.opacity}
          min={0}
          max={100}
          unit="percent"
          defaultValue={MASS_FX_STYLE_DEFAULTS.blending.opacity}
          onChange={(opacity) => onChange({ opacity }, "opacity")}
        />
      </FxGroup>
      <FxGroup title={t("massFx.groups.advancedBlending")}>
        <FxSlider
          label={t("massFx.fields.fillOpacity")}
          value={blending.fillOpacity}
          min={0}
          max={100}
          unit="percent"
          defaultValue={MASS_FX_STYLE_DEFAULTS.blending.fillOpacity}
          onChange={(fillOpacity) => onChange({ fillOpacity }, "fillOpacity")}
        />
        <div className="tm-fx-channels" role="group" aria-label={t("massFx.fields.channels")}>
          <span className="tm-fld-lab">{t("massFx.fields.channels")}</span>
          <div className="tm-fx-channels-row">
            {(["r", "g", "b"] as const).map((channel) => (
              <ToolCheckboxField
                key={channel}
                label={t(`massFx.fields.channel_${channel}`)}
                checked={blending.channels[channel]}
                onChange={(on) => setChannel(channel, on)}
              />
            ))}
          </div>
        </div>
        <ToolCheckboxField
          label={t("massFx.fields.blendInteriorAsGroup")}
          checked={blending.blendInteriorEffectsAsGroup}
          onChange={(blendInteriorEffectsAsGroup) =>
            onChange({ blendInteriorEffectsAsGroup }, "blendInteriorEffectsAsGroup")
          }
        />
        <ToolCheckboxField
          label={t("massFx.fields.transparencyShapesLayer")}
          checked={blending.transparencyShapesLayer}
          onChange={(transparencyShapesLayer) =>
            onChange({ transparencyShapesLayer }, "transparencyShapesLayer")
          }
        />
      </FxGroup>
      <FxGroup title={t("massFx.groups.globalLight")}>
        <FxSlider
          label={t("massFx.fields.angle")}
          value={globalLight.angle}
          min={-180}
          max={180}
          unit="degrees"
          defaultValue={MASS_FX_STYLE_DEFAULTS.globalLight.angle}
          mixed={lightMixed(globalLight.angle, page)}
          onChange={(angle) => onGlobalLight({ ...globalLight, angle })}
        />
        <FxSlider
          label={t("massFx.fields.altitude")}
          value={globalLight.altitude}
          min={0}
          max={90}
          unit="degrees"
          defaultValue={MASS_FX_STYLE_DEFAULTS.globalLight.altitude}
          mixed={lightMixed(globalLight.altitude, page)}
          onChange={(altitude) => onGlobalLight({ ...globalLight, altitude })}
        />
      </FxGroup>
    </>
  );
}
