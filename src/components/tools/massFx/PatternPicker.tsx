import { useEffect, useRef, useState } from "react";
import { ImagePlus, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  MASS_FX_PATTERNS,
  type MassFxPatternFill,
  type MassFxPatternKind,
} from "../../../domain/massFx";
import {
  addToCustomPatterns,
  removeFromCustomPatterns,
  useCustomPatterns,
} from "../../../hooks/useCustomPatterns";
import { pickUserFile } from "../../../services/tauriPicker";
import { invokeErrorMessage } from "../../../utils/invokeErrorMessage";
import type { AppSelectOption } from "../../AppSelect";
import { ToolSelectField } from "../layout";

/** What the engine can read a pattern from. It looks at what is in the file, not at its name. */
const PICTURE_EXTENSIONS = ["png", "jpg", "jpeg", "webp", "bmp", "gif", "tif", "tiff"];

/** The value of a custom pattern in the list, apart from the names of the built-in ones. */
const CUSTOM_PREFIX = "custom:";

type PatternPickerProps = {
  value: MassFxPatternFill;
  onChange: (value: MassFxPatternFill) => void;
};

/** The built-in patterns and the ones the user added, with the buttons to add and remove those. */
export function PatternPicker({ value, onChange }: PatternPickerProps) {
  const { t } = useTranslation("tools");
  const patterns = useCustomPatterns();
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** The pattern the user is asked about before it is removed. */
  const [removing, setRemoving] = useState<string | null>(null);
  // The file dialog can stay open while the style is changed, or outlast this effect's page.
  const latest = useRef<PatternPickerProps | null>(null);
  latest.current = { value, onChange };
  useEffect(
    () => () => {
      latest.current = null;
    },
    [],
  );

  const isCustom = value.pattern === "custom";
  const selected = isCustom ? patterns?.find((pattern) => pattern.id === value.customId) : undefined;
  const nameOf = (name: string): string => name || t("massFx.customPatterns.unnamed");

  const builtIn = t("massFx.customPatterns.builtInGroup");
  const custom = t("massFx.customPatterns.customGroup");
  const options: AppSelectOption[] = [
    ...MASS_FX_PATTERNS.map((pattern) => ({
      value: pattern,
      label: t(`massFx.patterns.${pattern}`),
      group: patterns?.length || isCustom ? builtIn : undefined,
    })),
    ...(patterns ?? []).map(({ id, name, thumb }) => ({
      value: `${CUSTOM_PREFIX}${id}`,
      label: nameOf(name),
      group: custom,
      leading: <img className="tm-fx-pattern-thumb" src={thumb} alt="" draggable={false} />,
    })),
  ];
  if (isCustom && !selected) {
    options.push({
      value: `${CUSTOM_PREFIX}${value.customId}`,
      // Until the engine has listed the patterns, nothing says that this one is gone.
      label: patterns ? t("massFx.customPatterns.removed") : t("massFx.customPatterns.customGroup"),
      group: custom,
      disabled: true,
    });
  }

  const select = (next: string): void =>
    onChange(
      next.startsWith(CUSTOM_PREFIX)
        ? { ...value, pattern: "custom", customId: next.slice(CUSTOM_PREFIX.length) }
        : { ...value, pattern: next as MassFxPatternKind, customId: "" },
    );

  const run = async (work: () => Promise<string | null>): Promise<void> => {
    setIsBusy(true);
    setError(null);
    try {
      setError(await work());
    } catch (problem) {
      setError(invokeErrorMessage(problem, String(problem)));
    } finally {
      setIsBusy(false);
    }
  };

  const add = (): Promise<void> =>
    run(async () => {
      const path = await pickUserFile({
        title: t("massFx.customPatterns.pickTitle"),
        extensions: PICTURE_EXTENSIONS,
        filterName: t("massFx.customPatterns.pickFilter"),
      });
      if (!path?.trim()) {
        return null;
      }
      const answer = await addToCustomPatterns(path);
      if ("error" in answer) {
        return answer.error;
      }
      const current = latest.current;
      current?.onChange({ ...current.value, pattern: "custom", customId: answer.pattern.id });
      return null;
    });

  const remove = (id: string): Promise<void> => {
    setRemoving(null);
    return run(async () => (await removeFromCustomPatterns(id))?.error ?? null);
  };

  const button = "tm-btn tm-btn-ghost tm-btn--sm";
  return (
    <div className="tm-fx-pattern">
      <ToolSelectField
        label={t("massFx.fields.pattern")}
        value={isCustom ? `${CUSTOM_PREFIX}${value.customId}` : value.pattern}
        options={options}
        onChange={select}
        menuClassName="tm-fx-menu"
      />
      {/* Above the buttons: the hint of the one that was pressed opens below it. */}
      {error ? (
        <p className="tm-tool-inline-error" role="alert">
          {error}
        </p>
      ) : null}
      {/* Without an engine there is nothing to keep a pattern. */}
      {patterns === null ? null : selected && removing === selected.id ? (
        <div
          className="tm-fx-pattern-confirm"
          role="group"
          aria-label={t("massFx.customPatterns.remove")}
        >
          <p>{t("massFx.customPatterns.removeQuestion", { name: nameOf(selected.name) })}</p>
          <div className="tm-fx-pattern-actions">
            <button type="button" className={button} autoFocus onClick={() => setRemoving(null)}>
              {t("common:cancel")}
            </button>
            <button type="button" className={button} onClick={() => void remove(selected.id)}>
              <Trash2 size={14} aria-hidden="true" /> {t("massFx.customPatterns.remove")}
            </button>
          </div>
        </div>
      ) : (
        <div className="tm-fx-pattern-actions">
          <button
            type="button"
            className={button}
            disabled={isBusy}
            title={t("massFx.customPatterns.addHint")}
            onClick={() => void add()}
          >
            <ImagePlus size={14} aria-hidden="true" /> {t("massFx.customPatterns.add")}
          </button>
          {selected ? (
            <button
              type="button"
              className={button}
              disabled={isBusy}
              onClick={() => setRemoving(selected.id)}
            >
              <Trash2 size={14} aria-hidden="true" /> {t("massFx.customPatterns.remove")}
            </button>
          ) : null}
        </div>
      )}
    </div>
  );
}
