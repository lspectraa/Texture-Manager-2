import { useEffect, useState, type ReactNode } from "react";
import { ArrowLeft, Plus } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  MENU_MAKER_PRESET_SYMBOL,
  type MenuMakerButtonMode,
  type MenuMakerButtonState,
  type MenuMakerFlip,
  type MenuMakerFonts,
  type MenuMakerLabelShadow,
  type MenuMakerLabelStroke,
  type MenuMakerResolved,
  type MenuMakerResolvedButton,
  type MenuMakerShape,
  type MenuMakerSymbolRef,
} from "../../../domain/menuMaker";
import {
  MENU_MAKER_TEMPLATE_SHAPES,
  countMenuMakerScopeFx,
  menuMakerFirstValue,
  menuMakerPart,
  menuMakerProvenance,
  menuMakerSymbolWords,
  menuMakerWithDefault,
  parseMenuMakerSymbolRef,
  type MenuMakerProvenance,
  type MenuMakerSettingPath,
} from "../../../domain/menuMakerScopes";
import { getMenuMakerFonts } from "../../../services/tauriMenuMaker";
import { SegmentedControl, TabsB } from "../layout";
import { FxSlider } from "../massFx/FxControls";
import { MenuFxSection } from "./MenuFxSection";
import {
  ColorField,
  ColorSetting,
  HueSetting,
  MixedSelect,
  NumberSetting,
  SelectSetting,
  SettingRow,
  assetName,
  kindName,
  scopeTitle,
  symbolSetLabel,
} from "./parts";
import { useMenuMaker } from "./studio";
import { templateHueBase, useAssetColor } from "./templateColor";
import { AssetThumb, BundledSymbol } from "./thumbs";

export type InspectorTab = "template" | "symbol" | "label" | "menuFx";
const TABS: readonly InspectorTab[] = ["template", "symbol", "label", "menuFx"];

const MODES: readonly MenuMakerButtonMode[] = ["compose", "baseOnly", "symbolOnly", "keepOriginal", "customArt"];
const STATES: readonly MenuMakerButtonState[] = ["normal", "on", "off", "disabled", "mod"];
const FLIPS: readonly MenuMakerFlip[] = ["none", "horizontal", "vertical", "both"];
const WEIGHTS = [100, 200, 300, 400, 500, 600, 700, 800, 900] as const;

/** What the engine uses when no scope says anything (`resolver.rs`). */
const DEFAULTS = {
  symbolSet: "phosphor",
  tint: "#ffffff",
  /** White multiplies by one: a template that no scope tints. */
  templateTint: "#ffffff",
  labelColor: "#ffffff",
  labelWeight: 700,
} as const;
/**
 * The sliders of a template's colors below its hue, in the order the engine applies them after
 * the tint (`raster.rs`). `factor` is what the slider shows for 1 of the engine's unit.
 */
const TEMPLATE_COLOR_SLIDERS: readonly {
  key: "saturation" | "brightness";
  min: number;
  max: number;
  unit: "percent";
  factor: number;
  read: (button: MenuMakerResolvedButton) => MenuMakerResolved<number>;
}[] = [
  {
    key: "saturation",
    min: -100,
    max: 100,
    unit: "percent",
    factor: 100,
    read: (button) => button.templateSaturation,
  },
  {
    key: "brightness",
    min: -100,
    max: 100,
    unit: "percent",
    factor: 100,
    read: (button) => button.templateBrightness,
  },
];
/** The library picture the colors of a template change: the template, or the artwork in its place. */
const colored = (button: MenuMakerResolvedButton): string | null =>
  button.mode.value === "customArt" ? button.art.value : button.template.value;
/** What "Add outline" and "Add shadow" start with, in fractions of the letter height. */
const NEW_STROKE: MenuMakerLabelStroke = { color: "#000000", width: 0.08 };
const NEW_SHADOW: MenuMakerLabelShadow = { color: "#000000", opacity: 0.5, offset: [0, 0.06], blur: 0.05 };
/** The sliders of a label's shadow, in percent of the letter height (the opacity in percent). */
const SHADOW_SLIDERS: readonly {
  key: "shadowOpacity" | "shadowX" | "shadowY" | "shadowBlur";
  min: number;
  max: number;
  read: (shadow: MenuMakerLabelShadow) => number;
  write: (shadow: MenuMakerLabelShadow, value: number) => MenuMakerLabelShadow;
}[] = [
  {
    key: "shadowOpacity",
    min: 0,
    max: 100,
    read: (shadow) => shadow.opacity,
    write: (shadow, opacity) => ({ ...shadow, opacity }),
  },
  {
    key: "shadowX",
    min: -100,
    max: 100,
    read: (shadow) => shadow.offset[0],
    write: (shadow, x) => ({ ...shadow, offset: [x, shadow.offset[1]] }),
  },
  {
    key: "shadowY",
    min: -100,
    max: 100,
    read: (shadow) => shadow.offset[1],
    write: (shadow, y) => ({ ...shadow, offset: [shadow.offset[0], y] }),
  },
  {
    key: "shadowBlur",
    min: 0,
    max: 50,
    read: (shadow) => shadow.blur,
    write: (shadow, blur) => ({ ...shadow, blur }),
  },
];
/** The option of the art-state select that means "the button's own state". */
const OWN_STATE = "own";

let fontsAsked: Promise<MenuMakerFonts | null> | null = null;

/** The fonts installed on the computer, read once. */
export function useMenuMakerFonts(): MenuMakerFonts | null {
  const [fonts, setFonts] = useState<MenuMakerFonts | null>(null);
  useEffect(() => {
    let gone = false;
    fontsAsked ??= getMenuMakerFonts().then((answer) => (answer.ok ? answer.value : null));
    void fontsAsked.then((value) => {
      if (value === null) {
        // Asked again the next time: the engine may answer then.
        fontsAsked = null;
      }
      if (!gone) {
        setFonts(value);
      }
    });
    return () => {
      gone = true;
    };
  }, []);
  return fonts;
}

/** Forgets the fonts that were read. For tests. */
export function forgetMenuMakerFonts(): void {
  fontsAsked = null;
}

type Resolve<T> = (button: MenuMakerResolvedButton) => MenuMakerResolved<T> | null | undefined;

/** The provenance of a setting at the scope on screen. */
function useProvenance() {
  const { project, scope, members, editState, resolving } = useMenuMaker();
  return <T,>(
    path: MenuMakerSettingPath,
    resolved: Resolve<T>,
    only?: (button: MenuMakerResolvedButton) => boolean,
    alsoHere?: readonly MenuMakerSettingPath[],
  ): MenuMakerProvenance<T> => {
    if (!project) {
      throw new Error("a setting is shown for an open menu");
    }
    return menuMakerProvenance<T>({
      project,
      scope,
      state: editState,
      path,
      members: only ? members.filter(only) : members,
      resolved,
      stale: resolving,
      alsoHere,
    });
  };
}

function Pick({
  thumb,
  label,
  value,
  children,
}: {
  thumb: ReactNode;
  label: string;
  value: string;
  children: ReactNode;
}) {
  return (
    <div className="tm-mm-pick">
      {thumb}
      <div className="tm-mm-pick-text">
        <span className="tm-fld-lab">{label}</span>
        <strong>{value}</strong>
      </div>
      <div className="tm-mm-pick-actions">{children}</div>
    </div>
  );
}

// ---- Template ------------------------------------------------------------------------------

function TemplateTab() {
  const { t } = useTranslation("tools");
  const studio = useMenuMaker();
  const provenance = useProvenance();
  const { members, library, editState } = studio;

  const shapes = MENU_MAKER_TEMPLATE_SHAPES.filter((shape) =>
    members.some((entry) => entry.button.shape === shape),
  );
  const mode = provenance<MenuMakerButtonMode>(["mode"], (button) => button.mode);
  const everyShape = provenance<string>(
    ["template", "id"],
    (button) => button.template,
    (button) => MENU_MAKER_TEMPLATE_SHAPES.includes(button.button.shape),
  );
  const everyShapeSet = everyShape.local.kind !== "inherit";
  const variant = provenance<MenuMakerButtonState>(["template", "variant"], (button) => button.templateVariant);
  const art = provenance<string>(["art"], (button) => button.art);
  const wantsArt = mode.value === "customArt" || art.local.kind !== "inherit" || art.value !== null;
  const tint = provenance<string>(["template", "tint"], (button) => button.templateTint);
  // The hue's track is painted with the template of the first button that has one.
  const drawn = members.find((entry) => colored(entry) !== null);
  const hueBase = templateHueBase(useAssetColor(drawn ? colored(drawn) : null), tint.value);
  const saturation = provenance<number>(["template", "saturation"], (button) => button.templateSaturation);
  const brightness = provenance<number>(["template", "brightness"], (button) => button.templateBrightness);
  // A symbol alone has no template to color. At a scope that stronger ones give another mode, its
  // colors still reach their buttons.
  const symbolsAlone = mode.value === "symbolOnly" && mode.overriddenBy.length === 0;

  const templateText = (row: MenuMakerProvenance<string>): string =>
    row.mixed
      ? t("menuMaker.provenance.mixedValue")
      : row.value
        ? assetName(t, library, row.value)
        : row.cleared
          ? t("menuMaker.template.none")
          : t("menuMaker.template.notChosen");

  const choose = (path: MenuMakerSettingPath, shape?: MenuMakerShape): void =>
    studio.openDialog({ type: "library", kind: "template", pick: { path, shape } });

  return (
    <>
      <SelectSetting
        label={t("menuMaker.mode.label")}
        path={["mode"]}
        provenance={mode}
        fallback="keepOriginal"
        options={MODES.map((value) => ({ value, label: t(`menuMaker.mode.options.${value}`) }))}
        hint={mode.value && !mode.mixed ? t(`menuMaker.mode.hints.${mode.value}`) : undefined}
      />

      {shapes.length === 0 ? <p className="tm-mm-hint">{t("menuMaker.template.noShapes")}</p> : null}
      {shapes.map((shape) => {
        const path: MenuMakerSettingPath = ["template", "shapes", shape];
        const row = provenance<string>(
          path,
          (button) => button.template,
          (button) => button.button.shape === shape,
          // One template for every shape, set here, is what these buttons get.
          [["template", "id"]],
        );
        const label = t("menuMaker.template.forShape", { shape: t(`menuMaker.shapes.${shape}`) });
        return (
          <SettingRow
            key={shape}
            label={label}
            provenance={row}
            path={path}
            allowNone
            noneLabel={t("menuMaker.template.noneAction")}
          >
            <Pick thumb={<AssetThumb id={row.mixed ? null : row.value} />} label={label} value={templateText(row)}>
              <button
                type="button"
                className="tm-btn tm-btn-ghost tm-btn--sm"
                disabled={everyShapeSet}
                onClick={() => choose(path, shape)}
              >
                {t("menuMaker.common.choose")}
              </button>
            </Pick>
          </SettingRow>
        );
      })}

      {shapes.length > 1 || everyShapeSet ? (
        everyShapeSet ? (
          <SettingRow
            label={t("menuMaker.template.everyShape")}
            provenance={everyShape}
            path={["template", "id"]}
          >
            <Pick
              thumb={<AssetThumb id={everyShape.value} />}
              label={t("menuMaker.template.everyShape")}
              value={templateText(everyShape)}
            >
              <button
                type="button"
                className="tm-btn tm-btn-ghost tm-btn--sm"
                onClick={() => choose(["template", "id"])}
              >
                {t("menuMaker.common.choose")}
              </button>
            </Pick>
            <p className="tm-mm-hint">{t("menuMaker.template.everyShapeWins")}</p>
          </SettingRow>
        ) : (
          <button
            type="button"
            className="tm-btn tm-btn-ghost tm-btn--sm tm-mm-wide-btn"
            onClick={() => choose(["template", "id"])}
          >
            <Plus size={14} strokeWidth={2} aria-hidden />
            {t("menuMaker.template.everyShapeAction")}
          </button>
        )
      ) : null}

      {shapes.length > 0 ? (
        <>
          <SettingRow label={t("menuMaker.template.variant")} provenance={variant} path={["template", "variant"]}>
            <MixedSelect
              label={t("menuMaker.template.variant")}
              hint={t("menuMaker.template.variantHint")}
              value={variant.value ?? OWN_STATE}
              mixed={variant.mixed}
              options={[
                { value: OWN_STATE, label: t("menuMaker.template.variantOwn") },
                ...STATES.map((value) => ({ value, label: t(`menuMaker.states.${value}`) })),
              ]}
              onChange={(next) => studio.edit(["template", "variant"], next === OWN_STATE ? undefined : next)}
            />
          </SettingRow>
          <NumberSetting
            label={t("menuMaker.template.scale")}
            path={["template", "scale"]}
            provenance={provenance<number>(["template", "scale"], (button) => button.templateScale)}
            min={10}
            max={200}
            unit="percent"
            factor={100}
            fallback={1}
          />
        </>
      ) : null}

      {wantsArt ? (
        <SettingRow label={t("menuMaker.art.label")} provenance={art} path={["art"]} allowNone>
          <Pick
            thumb={<AssetThumb id={art.mixed ? null : art.value} />}
            label={t("menuMaker.art.label")}
            value={
              art.mixed
                ? t("menuMaker.provenance.mixedValue")
                : art.value
                  ? assetName(t, library, art.value)
                  : t("menuMaker.art.notChosen")
            }
          >
            <button
              type="button"
              className="tm-btn tm-btn-ghost tm-btn--sm"
              onClick={() => studio.openDialog({ type: "library", kind: "art", pick: { path: ["art"] } })}
            >
              {t("menuMaker.common.choose")}
            </button>
          </Pick>
        </SettingRow>
      ) : null}
      {(shapes.length > 0 || wantsArt) && !symbolsAlone ? (
        <section className="tm-mm-colors" data-colors="template" aria-label={t("menuMaker.template.colors")}>
          <h4 className="tm-mm-subhead">{t("menuMaker.template.colors")}</h4>
          <p className="tm-mm-hint">
            {t("menuMaker.template.colorsHint")}
            {wantsArt ? ` ${t("menuMaker.template.colorsArt")}` : ""}
          </p>
          <ColorSetting
            label={t("menuMaker.template.tint")}
            path={["template", "tint"]}
            provenance={menuMakerWithDefault(tint, DEFAULTS.templateTint)}
            fallback={DEFAULTS.templateTint}
            // Offered where there is a tint to take away, not where no scope gives one.
            allowNone={tint.mixed || tint.value !== null}
            noneLabel={t("menuMaker.template.tintNone")}
          />
          <HueSetting
            label={t("menuMaker.template.hue")}
            path={["template", "hue"]}
            provenance={provenance<number>(["template", "hue"], (button) => button.templateHue)}
            base={hueBase}
            saturation={saturation.value ?? 0}
            brightness={brightness.value ?? 0}
          />
          {TEMPLATE_COLOR_SLIDERS.map((slider) => (
            <NumberSetting
              key={slider.key}
              label={t(`menuMaker.template.${slider.key}`)}
              path={["template", slider.key]}
              provenance={provenance<number>(["template", slider.key], slider.read)}
              min={slider.min}
              max={slider.max}
              unit={slider.unit}
              factor={slider.factor}
              fallback={0}
            />
          ))}
        </section>
      ) : null}
      {editState ? <p className="tm-mm-hint">{t("menuMaker.inspector.stateNote")}</p> : null}
    </>
  );
}

// ---- Symbol --------------------------------------------------------------------------------

function SymbolTab() {
  const { t } = useTranslation("tools");
  const studio = useMenuMaker();
  const provenance = useProvenance();
  const { members, library, builtIn } = studio;
  if (!builtIn) {
    return null;
  }

  const symbol = provenance<MenuMakerSymbolRef>(["symbol", "ref"], (button) => button.symbol);
  const offset = menuMakerWithDefault<[number, number]>(
    provenance<[number, number]>(["symbol", "offset"], (button) => button.symbolOffset),
    [0, 0],
  );

  // What is drawn: the same symbol for every button of the scope, or each its own.
  const picks = new Set(members.map((entry) => JSON.stringify(entry.symbolPick)));
  const onePick = picks.size === 1 ? members[0]?.symbolPick : undefined;
  const ref = symbol.mixed || symbol.value === null ? null : parseMenuMakerSymbolRef(symbol.value);
  const presetOf = members.length === 1 ? (members[0].preset ?? null) : null;

  let thumb: ReactNode = <span className="tm-mm-thumb" aria-hidden="true" />;
  let text: string;
  if (symbol.mixed) {
    text = t("menuMaker.provenance.mixedValue");
  } else if (ref === null) {
    text = t("menuMaker.symbol.none");
  } else if (ref.kind === "user") {
    thumb = <AssetThumb id={ref.asset} />;
    text = assetName(t, library, ref.asset);
  } else if (onePick?.kind === "bundled") {
    thumb = (
      <span className="tm-mm-thumb is-glyph">
        <BundledSymbol id={onePick.id} symbols={builtIn.symbols} />
      </span>
    );
    const words = menuMakerSymbolWords(onePick.id.slice(onePick.id.indexOf(":") + 1));
    text = ref.kind === "preset" ? t("menuMaker.symbol.presetNamed", { name: words }) : words;
  } else if (onePick?.kind === "missing") {
    text = t("menuMaker.symbol.missing", { id: onePick.id });
  } else if (ref.kind === "preset") {
    text = picks.size > 1 ? t("menuMaker.symbol.presetEach") : t("menuMaker.symbol.none");
  } else {
    text = menuMakerSymbolWords(ref.name);
  }

  return (
    <>
      <SelectSetting
        label={t("menuMaker.symbol.set")}
        path={["symbol", "set"]}
        provenance={provenance<string>(["symbol", "set"], (button) => button.symbolSet)}
        fallback={DEFAULTS.symbolSet}
        hint={t("menuMaker.symbol.setHint")}
        options={builtIn.symbols.sets.map((set) => ({
          value: set.id,
          label: `${symbolSetLabel(set)} (${set.style})`,
        }))}
      />
      <SettingRow
        label={t("menuMaker.symbol.label")}
        provenance={symbol}
        path={["symbol", "ref"]}
        allowNone
        noneLabel={t("menuMaker.symbol.noneAction")}
      >
        <Pick thumb={thumb} label={t("menuMaker.symbol.label")} value={text}>
          <button
            type="button"
            className="tm-btn tm-btn-ghost tm-btn--sm"
            onClick={() => studio.openDialog({ type: "symbols" })}
          >
            {t("menuMaker.common.choose")}
          </button>
          {symbol.mixed || symbol.value !== MENU_MAKER_PRESET_SYMBOL ? (
            <button
              type="button"
              className="tm-btn tm-btn-ghost tm-btn--sm"
              onClick={() => studio.edit(["symbol", "ref"], MENU_MAKER_PRESET_SYMBOL)}
              title={t("menuMaker.symbol.usePresetHint")}
            >
              {t("menuMaker.symbol.usePreset")}
            </button>
          ) : null}
        </Pick>
        {presetOf ? (
          <p className="tm-mm-hint">
            {t("menuMaker.symbol.presetIs", {
              name: menuMakerSymbolWords(presetOf.symbol.slice(presetOf.symbol.indexOf(":") + 1)),
              meaning: presetOf.meaningName,
            })}
            {presetOf.setFallback ? ` ${t("menuMaker.symbol.setFallback")}` : ""}
          </p>
        ) : null}
      </SettingRow>
      <ColorSetting
        label={t("menuMaker.symbol.tint")}
        path={["tint"]}
        provenance={provenance<string>(["tint"], (button) => button.tint)}
        fallback={DEFAULTS.tint}
        allowNone
        noneLabel={t("menuMaker.symbol.tintNone")}
      />
      <NumberSetting
        label={t("menuMaker.symbol.scale")}
        path={["symbol", "scale"]}
        provenance={provenance<number>(["symbol", "scale"], (button) => button.symbolScale)}
        min={10}
        max={400}
        unit="percent"
        factor={100}
        fallback={1}
      />
      <NumberSetting
        label={t("menuMaker.symbol.padding")}
        path={["symbol", "padding"]}
        provenance={provenance<number>(["symbol", "padding"], (button) => button.symbolPadding)}
        min={0}
        max={45}
        unit="percent"
        factor={100}
        fallback={0}
      />
      <SettingRow label={t("menuMaker.symbol.offset")} provenance={offset} path={["symbol", "offset"]}>
        {([0, 1] as const).map((axis) => {
          const part = menuMakerPart(offset, (value) => value[axis]);
          return (
            <FxSlider
              key={axis}
              label={t(axis === 0 ? "menuMaker.symbol.offsetX" : "menuMaker.symbol.offsetY")}
              value={Math.round((part.value ?? 0) * 100)}
              min={-100}
              max={100}
              unit="percent"
              defaultValue={0}
              mixed={part.mixed ? t("menuMaker.provenance.mixedValue") : undefined}
              onChange={(next) =>
                studio.editEach<[number, number]>(
                  ["symbol", "offset"],
                  offset,
                  (now) => (axis === 0 ? [next / 100, now?.[1] ?? 0] : [now?.[0] ?? 0, next / 100]),
                  true,
                )
              }
            />
          );
        })}
      </SettingRow>
      <NumberSetting
        label={t("menuMaker.symbol.rotation")}
        path={["symbol", "rotation"]}
        provenance={provenance<number>(["symbol", "rotation"], (button) => button.symbolRotation)}
        min={-360}
        max={360}
        unit="degrees"
        fallback={0}
      />
      <SelectSetting
        label={t("menuMaker.symbol.flip")}
        path={["symbol", "flip"]}
        provenance={provenance<MenuMakerFlip>(["symbol", "flip"], (button) => button.symbolFlip)}
        fallback="none"
        options={FLIPS.map((value) => ({ value, label: t(`menuMaker.symbol.flips.${value}`) }))}
      />
    </>
  );
}

// ---- Label ---------------------------------------------------------------------------------

function LabelTab() {
  const { t } = useTranslation("tools");
  const studio = useMenuMaker();
  const provenance = useProvenance();
  const fonts = useMenuMakerFonts();

  const text = provenance<string>(["label", "text"], (button) => button.labelText);
  const font = provenance<string>(["label", "font"], (button) => button.labelFont);
  const italic = menuMakerWithDefault(
    provenance<boolean>(["label", "italic"], (button) => button.labelItalic),
    false,
  );
  const stroke = provenance<MenuMakerLabelStroke>(["label", "stroke"], (button) => button.labelStroke);
  const shadow = provenance<MenuMakerLabelShadow>(["label", "shadow"], (button) => button.labelShadow);
  // An outline and a shadow hold several values. Each part is mixed or not on its own, and a
  // change to one part leaves the others of every button as they are.
  const mixedWord = (part: { mixed: boolean }): string | undefined =>
    part.mixed ? t("menuMaker.provenance.mixedValue") : undefined;
  const strokeFrom = menuMakerFirstValue(stroke);
  const strokeColor = menuMakerPart(stroke, (value) => value.color);
  const strokeWidth = menuMakerPart(stroke, (value) => value.width);
  const setStroke = (patch: Partial<MenuMakerLabelStroke>): void =>
    studio.editEach(["label", "stroke"], stroke, (now) => ({ ...(now ?? NEW_STROKE), ...patch }), true);
  const shadowFrom = menuMakerFirstValue(shadow);
  const shadowColor = menuMakerPart(shadow, (value) => value.color);
  const setShadow = (change: (shadow: MenuMakerLabelShadow) => MenuMakerLabelShadow): void =>
    studio.editEach(["label", "shadow"], shadow, (now) => change(now ?? NEW_SHADOW), true);
  const fontName = font.mixed ? null : (font.value ?? fonts?.defaultFamily ?? null);
  const installed = fontName === null || fonts === null || fonts.families.some((entry) => entry.name === fontName);

  return (
    <>
      <SettingRow
        label={t("menuMaker.label.text")}
        provenance={text}
        path={["label", "text"]}
        allowNone
        noneLabel={t("menuMaker.label.textNone")}
      >
        <label className="tm-fld">
          <span className="tm-fld-lab">{t("menuMaker.label.text")}</span>
          <span className="tm-inp-well">
            <textarea
              className="tm-inp tm-mm-textarea"
              rows={2}
              maxLength={80}
              value={text.mixed ? "" : (text.value ?? "")}
              placeholder={text.mixed ? t("menuMaker.provenance.mixedValue") : t("menuMaker.label.textPlaceholder")}
              // Emptied: the scope says nothing about the text again. "No Text" is the way to none.
              onChange={(event) => studio.edit(["label", "text"], event.target.value || undefined, true)}
            />
          </span>
          <span className="tm-fld-hint">{t("menuMaker.label.textHint")}</span>
        </label>
      </SettingRow>

      <SettingRow label={t("menuMaker.label.font")} provenance={font} path={["label", "font"]}>
        <Pick
          thumb={
            <span className="tm-mm-thumb tm-mm-font-sample" style={{ fontFamily: fontName ? `"${fontName}"` : undefined }}>
              Aa
            </span>
          }
          label={t("menuMaker.label.font")}
          value={
            font.mixed
              ? t("menuMaker.provenance.mixedValue")
              : font.value
                ? font.value
                : fonts?.defaultFamily
                  ? t("menuMaker.label.fontDefault", { name: fonts.defaultFamily })
                  : t("menuMaker.label.fontNone")
          }
        >
          <button
            type="button"
            className="tm-btn tm-btn-ghost tm-btn--sm"
            onClick={() => studio.openDialog({ type: "fonts" })}
          >
            {t("menuMaker.common.choose")}
          </button>
        </Pick>
        {installed ? null : (
          <p className="tm-mm-hint is-warning">{t("menuMaker.label.fontMissing", { name: fontName })}</p>
        )}
      </SettingRow>

      <SelectSetting
        label={t("menuMaker.label.weight")}
        path={["label", "weight"]}
        provenance={provenance<number>(["label", "weight"], (button) => button.labelWeight)}
        fallback={DEFAULTS.labelWeight}
        toValue={Number}
        options={WEIGHTS.map((weight) => ({
          value: String(weight),
          label: t(`menuMaker.label.weights.${weight}`),
        }))}
      />
      <SettingRow label={t("menuMaker.label.italic")} provenance={italic} path={["label", "italic"]}>
        <label className="tm-chk">
          <input
            type="checkbox"
            checked={italic.value === true}
            ref={(node) => {
              if (node) {
                node.indeterminate = italic.mixed;
              }
            }}
            onChange={(event) => studio.edit(["label", "italic"], event.target.checked)}
          />
          <span className="tm-chk-ui" aria-hidden="true" />
          <span className="tm-chk-lab">{t("menuMaker.label.italic")}</span>
        </label>
      </SettingRow>
      <ColorSetting
        label={t("menuMaker.label.color")}
        path={["label", "color"]}
        provenance={provenance<string>(["label", "color"], (button) => button.labelColor)}
        fallback={DEFAULTS.labelColor}
      />
      <NumberSetting
        label={t("menuMaker.label.scale")}
        path={["label", "scale"]}
        provenance={provenance<number>(["label", "scale"], (button) => button.labelScale)}
        min={10}
        max={400}
        unit="percent"
        factor={100}
        fallback={1}
      />

      <SettingRow
        label={t("menuMaker.label.stroke")}
        provenance={stroke}
        path={["label", "stroke"]}
        allowNone={stroke.mixed || stroke.value !== null}
        noneLabel={t("menuMaker.label.strokeNone")}
      >
        {stroke.mixed || stroke.value ? (
          <>
            <ColorField
              label={t("menuMaker.label.strokeColor")}
              value={strokeColor.value ?? strokeFrom?.value.color ?? NEW_STROKE.color}
              mixed={strokeColor.mixed}
              startsFrom={strokeFrom?.name}
              onChange={(color) => setStroke({ color })}
              onCommit={studio.settle}
            />
            <FxSlider
              label={t("menuMaker.label.strokeWidth")}
              value={Math.round((strokeWidth.value ?? NEW_STROKE.width) * 100)}
              min={0}
              max={50}
              unit="percent"
              defaultValue={Math.round(NEW_STROKE.width * 100)}
              mixed={mixedWord(strokeWidth)}
              onChange={(next) => setStroke({ width: next / 100 })}
            />
          </>
        ) : (
          <button
            type="button"
            className="tm-btn tm-btn-ghost tm-btn--sm tm-mm-wide-btn"
            onClick={() => studio.edit(["label", "stroke"], NEW_STROKE)}
          >
            <Plus size={14} strokeWidth={2} aria-hidden />
            {t("menuMaker.label.strokeAdd")}
          </button>
        )}
      </SettingRow>

      <SettingRow
        label={t("menuMaker.label.shadow")}
        provenance={shadow}
        path={["label", "shadow"]}
        allowNone={shadow.mixed || shadow.value !== null}
        noneLabel={t("menuMaker.label.shadowNone")}
      >
        {shadow.mixed || shadow.value ? (
          <>
            <ColorField
              label={t("menuMaker.label.shadowColor")}
              value={shadowColor.value ?? shadowFrom?.value.color ?? NEW_SHADOW.color}
              mixed={shadowColor.mixed}
              startsFrom={shadowFrom?.name}
              onChange={(color) => setShadow((now) => ({ ...now, color }))}
              onCommit={studio.settle}
            />
            {SHADOW_SLIDERS.map((slider) => {
              const part = menuMakerPart(shadow, slider.read);
              return (
                <FxSlider
                  key={slider.key}
                  label={t(`menuMaker.label.${slider.key}`)}
                  value={Math.round((part.value ?? slider.read(NEW_SHADOW)) * 100)}
                  min={slider.min}
                  max={slider.max}
                  unit="percent"
                  defaultValue={Math.round(slider.read(NEW_SHADOW) * 100)}
                  mixed={mixedWord(part)}
                  onChange={(next) => setShadow((now) => slider.write(now, next / 100))}
                />
              );
            })}
          </>
        ) : (
          <button
            type="button"
            className="tm-btn tm-btn-ghost tm-btn--sm tm-mm-wide-btn"
            onClick={() => studio.edit(["label", "shadow"], NEW_SHADOW)}
          >
            <Plus size={14} strokeWidth={2} aria-hidden />
            {t("menuMaker.label.shadowAdd")}
          </button>
        )}
      </SettingRow>
    </>
  );
}

// ---- The inspector -------------------------------------------------------------------------

/**
 * The right side: the settings of the scope on screen (the tree's row, or the buttons picked in
 * the grid), each with where its value comes from.
 */
export function Inspector() {
  const { t } = useTranslation("tools");
  const studio = useMenuMaker();
  const [tab, setTab] = useState<InspectorTab>("template");
  const { project, builtIn, scope, members, editState, selection, browseScope } = studio;
  if (!project || !builtIn) {
    return null;
  }

  const groupNameOf = (id: string): string => project.groups.find((group) => group.id === id)?.name ?? id;
  const states = STATES.filter((state) => members.some((entry) => entry.button.state === state));
  const kind = scope.type === "kind" ? builtIn.catalog.kinds.find((entry) => entry.id === scope.id) : undefined;
  const single = scope.type === "buttons" && members.length === 1 ? members[0] : null;
  // Beside the tab's name: the Menu FX settings made at this scope, as the tree counts them.
  const fxCount =
    countMenuMakerScopeFx(project, scope, editState, "template") +
    countMenuMakerScopeFx(project, scope, editState, "symbol");

  return (
    <aside
      className="tm-mm-inspector"
      aria-label={t("menuMaker.inspector.aria")}
      onPointerUp={studio.settle}
      onBlur={studio.settle}
    >
      <header className="tm-mm-inspector-head">
        <span className="tm-mm-kicker">{t(`menuMaker.scope.types.${scope.type}`)}</span>
        <h3 data-testid="menu-maker-scope-title">{scopeTitle(t, builtIn, scope, groupNameOf)}</h3>
        <p>
          {t("menuMaker.inspector.reaches", { count: members.length })}
          {single ? ` · ${kindName(t, builtIn, single.button.kind)}` : ""}
        </p>
        {selection.length > 0 ? (
          <button type="button" className="tm-mm-link" onClick={() => studio.setSelection([])}>
            <ArrowLeft size={12} strokeWidth={2.2} aria-hidden />
            {t("menuMaker.inspector.backTo", { name: scopeTitle(t, builtIn, browseScope, groupNameOf) })}
          </button>
        ) : null}
        {kind && !kind.enabledInV1 ? <p className="tm-mm-hint is-warning">{t("menuMaker.tree.laterHint")}</p> : null}
        {states.length > 1 || editState ? (
          <SegmentedControl
            aria-label={t("menuMaker.inspector.stateAria")}
            value={editState ?? "any"}
            options={[
              { value: "any", label: t("menuMaker.inspector.anyState") },
              ...states.map((state) => ({ value: state, label: t(`menuMaker.states.${state}`) })),
            ]}
            onChange={(next) => studio.setEditState(next === "any" ? null : (next as MenuMakerButtonState))}
            className="tm-mm-seg"
          />
        ) : null}
      </header>

      <TabsB
        aria-label={t("menuMaker.inspector.tabsAria")}
        idBase="tm-mm-inspector"
        value={tab}
        options={TABS.map((value) => ({
          value,
          label:
            value === "menuFx" && fxCount > 0
              ? `${t(`menuMaker.inspector.tabs.${value}`)} (${fxCount})`
              : t(`menuMaker.inspector.tabs.${value}`),
        }))}
        onChange={setTab}
        className="tm-mm-tabs"
      />

      <div
        className="tm-mm-inspector-body"
        role="tabpanel"
        id={`tm-mm-inspector-panel-${tab}`}
        aria-labelledby={`tm-mm-inspector-tab-${tab}`}
      >
        {members.length === 0 ? (
          <p className="tm-mm-empty">
            {studio.buttons.length === 0 ? t("menuMaker.preview.loading") : t("menuMaker.inspector.noButtons")}
          </p>
        ) : tab === "template" ? (
          <TemplateTab />
        ) : tab === "symbol" ? (
          <SymbolTab />
        ) : tab === "label" ? (
          <LabelTab />
        ) : (
          <MenuFxSection />
        )}
      </div>
    </aside>
  );
}
