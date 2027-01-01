import { useRef, type ReactNode } from "react";
import type { TFunction } from "i18next";
import { RotateCcw } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  MENU_MAKER_NONE,
  type MenuMakerAssetRecord,
  type MenuMakerSettingSource,
} from "../../../domain/menuMaker";
import {
  menuMakerFirstValue,
  menuMakerScopeOfSource,
  menuMakerWithDefault,
  type MenuMakerProvenance,
  type MenuMakerScope,
  type MenuMakerSettingPath,
} from "../../../domain/menuMakerScopes";
import { ColorInspector } from "../../colorPicker/ColorInspector";
import { ColorTrigger } from "../../colorPicker/ColorTrigger";
import { useColorPicker } from "../../colorPicker/useColorPicker";
import {
  applyHsvDeltaToRgb,
  buildHsvTrackGradient,
  HsvSliderRow,
  sliderTrackStyle,
  type RgbColor,
} from "../hsvSlider";
import { ToolSelectField } from "../layout";
import { FxSlider, type FxUnit } from "../massFx/FxControls";
export { MenuMakerDialog } from "./MenuMakerDialog";
import { MENU_MAKER_GEODE_FAMILY, useMenuMaker, type MenuMakerBuiltIn } from "./studio";

// ---- Names ---------------------------------------------------------------------------------

/** A family's name in the user's language. The catalog's English name is the fallback. */
export function familyName(t: TFunction, builtIn: MenuMakerBuiltIn | null, id: string): string {
  if (id === MENU_MAKER_GEODE_FAMILY) {
    return t("tools:menuMaker.families.geode");
  }
  const known = builtIn?.catalog.families.find((family) => family.id === id);
  return t(`tools:menuMaker.families.${id}`, { defaultValue: known?.name ?? id });
}

/**
 * A kind's name in the user's language. The catalog and Geode name their kinds in English, which is
 * the fallback for a kind the app has no text for. A kind's id has a dot (`round.symbol`), which
 * the texts cannot have in a key, so the text is under `round_symbol`.
 */
export function kindName(t: TFunction, builtIn: MenuMakerBuiltIn | null, id: string): string {
  const english =
    builtIn?.catalog.kinds.find((kind) => kind.id === id)?.name ??
    builtIn?.geodeKinds.find((kind) => kind.id === id)?.name ??
    id;
  return t(`tools:menuMaker.kinds.${id.replace(/\./g, "_")}`, { defaultValue: english });
}

/** A frame name without its ending and its mod: `GJ_infoBtn_001.png` is `GJ_infoBtn_001`. */
export function buttonLabel(name: string): string {
  return (name.split("/").pop() ?? name).replace(/\.png$/i, "");
}

export function scopeTitle(
  t: TFunction,
  builtIn: MenuMakerBuiltIn | null,
  scope: MenuMakerScope,
  groupNameOf: (id: string) => string,
): string {
  switch (scope.type) {
    case "global":
      return t("tools:menuMaker.scope.global");
    case "family":
      return familyName(t, builtIn, scope.id);
    case "kind":
      return kindName(t, builtIn, scope.id);
    case "group":
      return groupNameOf(scope.id);
    case "buttons":
      return scope.names.length === 1
        ? buttonLabel(scope.names[0])
        : t("tools:menuMaker.scope.buttons", { count: scope.names.length });
  }
}

/** The layer a value comes from, as words. */
export function sourceLabel(
  t: TFunction,
  builtIn: MenuMakerBuiltIn | null,
  source: MenuMakerSettingSource,
): string {
  switch (source.layer) {
    case "global":
      return t("tools:menuMaker.source.global");
    case "family":
      return t("tools:menuMaker.source.family", { name: familyName(t, builtIn, source.id) });
    case "kind":
      return t("tools:menuMaker.source.kind", { name: kindName(t, builtIn, source.id) });
    case "group":
      return t("tools:menuMaker.source.group", { name: source.name });
    case "button":
      return t("tools:menuMaker.source.button");
    case "catalog":
      return t("tools:menuMaker.source.catalog");
    case "preset":
      return t("tools:menuMaker.source.preset");
    case "builtIn":
      return t("tools:menuMaker.source.builtIn");
  }
}

/**
 * A symbol set's name as the screen says it. Menu Maker says "symbols", so the word "Icons" a
 * set carries at the end of its own name is left out where a set is chosen. The credits keep
 * the full name: there it names someone's work.
 */
export function symbolSetLabel(set: { name: string }): string {
  return set.name.replace(/\s+icons$/i, "");
}

/**
 * A scope's name on its own, for a tag too small for "family Main Menu": the tag's color says
 * which kind of scope it is.
 */
export function sourceShortLabel(
  t: TFunction,
  builtIn: MenuMakerBuiltIn | null,
  source: MenuMakerSettingSource,
): string {
  switch (source.layer) {
    case "family":
      return familyName(t, builtIn, source.id);
    case "kind":
      return kindName(t, builtIn, source.id);
    case "group":
      return source.name;
    default:
      return sourceLabel(t, builtIn, source);
  }
}

/** The name of a picture of the library, or a word for one that is gone. */
export function assetName(t: TFunction, library: readonly MenuMakerAssetRecord[], id: string): string {
  return library.find((asset) => asset.id === id)?.name ?? t("tools:menuMaker.library.missing");
}

// ---- A setting with where it comes from -----------------------------------------------------

type SettingRowProps<T> = {
  /** What the setting is, for the names of its buttons. */
  label: string;
  provenance: MenuMakerProvenance<T>;
  path: MenuMakerSettingPath;
  /** Offers "None": the buttons have none of this, whatever a weaker scope says. */
  allowNone?: boolean;
  noneLabel?: string;
  children: ReactNode;
};

/**
 * One setting of the scope on screen: its control, then where the value comes from. "Set here"
 * and "None here" can be reset to what the weaker scopes give; an inherited value names its
 * scope, and a scope whose buttons take the setting from a stronger one says how many.
 */
export function SettingRow<T>({
  label,
  provenance,
  path,
  allowNone = false,
  noneLabel,
  children,
}: SettingRowProps<T>) {
  const { t } = useTranslation("tools");
  const studio = useMenuMaker();
  const { local, source, mixed, overriddenBy, pending } = provenance;
  const state = local.kind === "inherit" ? (mixed ? "mixed" : "inherit") : local.kind;
  const target = source && local.kind === "inherit" ? menuMakerScopeOfSource(source, null) : null;

  let origin: ReactNode;
  if (local.kind === "set") {
    origin = t("menuMaker.provenance.setHere");
  } else if (local.kind === "none") {
    origin = t("menuMaker.provenance.noneHere");
  } else if (local.kind === "mixed") {
    origin = t("menuMaker.provenance.mixedHere");
  } else if (pending) {
    // Just reset: the engine still answers for the setting that was here a moment ago.
    origin = t("menuMaker.preview.updating");
  } else if (mixed) {
    origin = t("menuMaker.provenance.mixed");
  } else if (!source) {
    // One value for all of them, from a kind here and a group there.
    origin = t("menuMaker.provenance.fromSeveral");
  } else {
    const name = sourceLabel(t, studio.builtIn, source);
    origin = target ? (
      <button
        type="button"
        className="tm-mm-link"
        onClick={() => studio.setBrowseScope(target)}
        title={t("menuMaker.provenance.goTo", { name })}
      >
        {t("menuMaker.provenance.from", { name })}
      </button>
    ) : (
      t("menuMaker.provenance.from", { name })
    );
  }

  return (
    <div className={`tm-mm-set is-${state}`} data-setting={path.join(".")} data-provenance={state}>
      <div className="tm-mm-set-ctl">{children}</div>
      <div className="tm-mm-set-meta">
        <span className="tm-mm-set-dot" aria-hidden="true" />
        <span className="tm-mm-set-origin">{origin}</span>
        {allowNone && local.kind !== "none" ? (
          <button
            type="button"
            className="tm-mm-link"
            onClick={() => studio.edit(path, MENU_MAKER_NONE)}
            aria-label={`${label}: ${noneLabel ?? t("menuMaker.provenance.none")}`}
          >
            {noneLabel ?? t("menuMaker.provenance.none")}
          </button>
        ) : null}
        {local.kind !== "inherit" ? (
          <button
            type="button"
            className="tm-mm-link tm-mm-set-reset"
            onClick={() => studio.edit(path, undefined)}
            aria-label={`${label}: ${t("menuMaker.provenance.reset")}`}
            title={t("menuMaker.provenance.resetHint")}
          >
            <RotateCcw size={11} strokeWidth={2.2} aria-hidden />
            {t("menuMaker.provenance.reset")}
          </button>
        ) : null}
      </div>
      {overriddenBy.length > 0 ? (
        <button
          type="button"
          className="tm-mm-link tm-mm-set-over"
          onClick={() => studio.setSelection(overriddenBy)}
          title={t("menuMaker.provenance.overriddenHint")}
        >
          {t("menuMaker.provenance.overridden", { count: overriddenBy.length })}
        </button>
      ) : null}
    </div>
  );
}

// ---- Controls ------------------------------------------------------------------------------

type NumberSettingProps = {
  label: string;
  path: MenuMakerSettingPath;
  provenance: MenuMakerProvenance<number>;
  min: number;
  max: number;
  unit?: FxUnit;
  /** What the slider shows for 1 of the engine's unit: 100 for a factor shown in percent. */
  factor?: number;
  /** In the engine's unit: what the buttons get when no scope says anything. */
  fallback: number;
};

/** A number of the scope: a slider and the number to type, like a value of a layer effect. */
export function NumberSetting({
  label,
  path,
  provenance,
  min,
  max,
  unit = "none",
  factor = 1,
  fallback,
}: NumberSettingProps) {
  const { t } = useTranslation("tools");
  const studio = useMenuMaker();
  const shown = menuMakerWithDefault(provenance, fallback);
  return (
    <SettingRow label={label} provenance={shown} path={path}>
      <FxSlider
        label={label}
        value={Math.round((shown.value ?? fallback) * factor)}
        mixed={shown.mixed ? t("menuMaker.provenance.mixedValue") : undefined}
        min={min}
        max={max}
        unit={unit}
        defaultValue={Math.round(fallback * factor)}
        onChange={(next) => studio.edit(path, next / factor, true)}
      />
    </SettingRow>
  );
}

/** How far a hue turns each way, in degrees: the whole wheel. */
const HUE_TURN = 180;

type HueSettingProps = Pick<NumberSettingProps, "label" | "path" | "provenance"> & {
  /** The color the hue is turned of, and the other changes of it: what the track is painted with. */
  base: RgbColor;
  saturation: number;
  brightness: number;
};

/**
 * The hue of a template: the colored slider of Geode Sprites and Menu Recolor. Its track shows
 * the color each turn gives, by the same change of color the engine makes.
 */
export function HueSetting({ label, path, provenance, base, saturation, brightness }: HueSettingProps) {
  const { t } = useTranslation("tools");
  const studio = useMenuMaker();
  const shown = menuMakerWithDefault(provenance, 0);
  const delta = { hueDeg: shown.value ?? 0, satDelta: saturation, valDelta: brightness };
  return (
    <SettingRow label={label} provenance={shown} path={path}>
      <HsvSliderRow
        label={label}
        channel="hueDeg"
        min={-HUE_TURN}
        max={HUE_TURN}
        step={1}
        value={Math.round(delta.hueDeg)}
        mixed={shown.mixed ? t("menuMaker.provenance.mixedValue") : undefined}
        trackStyle={sliderTrackStyle(
          buildHsvTrackGradient(base, delta, "hueDeg", -HUE_TURN, HUE_TURN),
          applyHsvDeltaToRgb(base, delta),
        )}
        onChange={(next) => studio.edit(path, next, true)}
        onReset={() => studio.edit(path, 0, true)}
      />
    </SettingRow>
  );
}

type SelectSettingProps<T extends string | number> = {
  label: string;
  path: MenuMakerSettingPath;
  provenance: MenuMakerProvenance<T>;
  options: readonly { value: string; label: string }[];
  /** What the buttons get when no scope says anything. */
  fallback: T;
  /** The setting's value for an option, when it is not the option's text (a number). */
  toValue?: (option: string) => T;
  hint?: string;
  allowNone?: boolean;
  noneLabel?: string;
};

const MIXED_OPTION = "\u0000mixed";

type MixedSelectProps = {
  label: string;
  hint?: string;
  value: string;
  /** The buttons differ: the select says so, and offers every option. */
  mixed: boolean;
  options: readonly { value: string; label: string }[];
  onChange: (value: string) => void;
};

/** A select that says "Mixed" while the buttons differ, until one option is chosen for all. */
export function MixedSelect({ label, hint, value, mixed, options, onChange }: MixedSelectProps) {
  const { t } = useTranslation("tools");
  return (
    <ToolSelectField
      label={label}
      hint={hint}
      value={mixed ? MIXED_OPTION : value}
      options={
        mixed
          ? [{ value: MIXED_OPTION, label: t("menuMaker.provenance.mixedValue"), disabled: true }, ...options]
          : options
      }
      onChange={(next) => {
        if (next !== MIXED_OPTION) {
          onChange(next);
        }
      }}
    />
  );
}

export function SelectSetting<T extends string | number>({
  label,
  path,
  provenance,
  options,
  fallback,
  toValue,
  hint,
  allowNone,
  noneLabel,
}: SelectSettingProps<T>) {
  const studio = useMenuMaker();
  const shown = menuMakerWithDefault(provenance, fallback);
  return (
    <SettingRow
      label={label}
      provenance={shown}
      path={path}
      allowNone={allowNone}
      noneLabel={noneLabel}
    >
      <MixedSelect
        label={label}
        hint={hint}
        value={String(shown.value ?? fallback)}
        mixed={shown.mixed}
        options={options}
        onChange={(next) => studio.edit(path, toValue ? toValue(next) : next)}
      />
    </SettingRow>
  );
}

type ColorSettingProps = {
  label: string;
  path: MenuMakerSettingPath;
  provenance: MenuMakerProvenance<string>;
  /** `#rrggbb`: what the buttons get when no scope says anything. */
  fallback: string;
  allowNone?: boolean;
  noneLabel?: string;
};

/** A color of the scope, with the app's color picker docked below it. */
export function ColorSetting({ label, path, provenance, fallback, allowNone, noneLabel }: ColorSettingProps) {
  const studio = useMenuMaker();
  const first = menuMakerFirstValue(provenance);
  return (
    <SettingRow
      label={label}
      provenance={provenance}
      path={path}
      allowNone={allowNone}
      noneLabel={noneLabel}
    >
      <ColorField
        label={label}
        value={provenance.value ?? first?.value ?? fallback}
        mixed={provenance.mixed}
        startsFrom={first?.name}
        onChange={(hex) => studio.edit(path, hex, true)}
        onCommit={studio.settle}
      />
    </SettingRow>
  );
}

type ColorFieldProps = {
  label: string;
  /** `#rrggbb`. While the buttons differ: the color the picker starts from. */
  value: string;
  /** The buttons have different colors: the field shows none of them. */
  mixed?: boolean;
  /** The button whose color `value` is, while they differ. */
  startsFrom?: string;
  onChange: (hex: string) => void;
  onCommit: () => void;
};

/** A color with its label: the swatch that opens the picker, which docks below the field. */
export function ColorField({ label, value, mixed = false, startsFrom, onChange, onCommit }: ColorFieldProps) {
  const { t } = useTranslation("tools");
  const picker = useColorPicker();
  const fieldRef = useRef<HTMLDivElement>(null);
  const hex = value.toUpperCase();
  return (
    <>
      <div ref={fieldRef} className="tm-fld tm-fx-color">
        <span className="tm-fld-lab" aria-hidden="true">
          {label}
        </span>
        <ColorTrigger
          {...picker.triggerProps()}
          label={label}
          hex={hex}
          mixed={mixed ? t("menuMaker.provenance.mixedValue") : undefined}
        />
      </div>
      {picker.open && mixed && startsFrom ? (
        <p className="tm-mm-hint">{t("menuMaker.provenance.startsFrom", { name: buttonLabel(startsFrom) })}</p>
      ) : null}
      {picker.open ? (
        <ColorInspector
          {...picker.inspectorProps}
          title={label}
          value={hex}
          mixed={mixed}
          dockTo={fieldRef}
          onChange={(next) => onChange(next.toLowerCase())}
          onCommit={onCommit}
        />
      ) : null}
    </>
  );
}
