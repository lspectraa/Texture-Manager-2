import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  MASS_FX_EFFECT_ORDER,
  canAddMassFxEffect,
  massFxEffectRows,
  maxMassFxInstances,
  type MassFxEffectKind,
  type MassFxStyle,
} from "../../../domain/massFx";

/** The page the editor shows: Blending Options, or one row of the effect list. */
export type MassFxSelection = { page: "blending" } | { page: "effect"; index: number };

type EffectListProps = {
  style: MassFxStyle;
  selection: MassFxSelection;
  onSelect: (selection: MassFxSelection) => void;
  onToggle: (index: number, enabled: boolean) => void;
  onAdd: (kind: MassFxEffectKind) => void;
  onRemove: (index: number) => void;
  onMove: (index: number, direction: -1 | 1) => void;
};

/**
 * The left side of the Layer Style dialog: Blending Options, then every effect in the order
 * Photoshop lists them. A tick switches an effect on, the name opens its page, and "+" adds
 * another one of a kind that can be used several times.
 */
export function EffectList({
  style,
  selection,
  onSelect,
  onToggle,
  onAdd,
  onRemove,
  onMove,
}: EffectListProps) {
  const { t } = useTranslation("tools");
  const rows = massFxEffectRows(style);
  const selectedRow =
    selection.page === "effect" ? rows.find((row) => row.index === selection.index) : undefined;
  const footButton = "tm-btn tm-btn-ghost tm-btn--sm tm-fx-icon-btn";

  return (
    <div className="tm-fx-list">
      <button
        type="button"
        className={`tm-fx-row tm-fx-row--page${selection.page === "blending" ? " is-on" : ""}`}
        aria-current={selection.page === "blending" ? "true" : undefined}
        onClick={() => onSelect({ page: "blending" })}
      >
        <span className="tm-fx-row-name">{t("massFx.blendingOptions")}</span>
      </button>
      <ul className="tm-fx-rows" aria-label={t("massFx.effectListAria")}>
        {MASS_FX_EFFECT_ORDER.map((kind) => {
          const name = t(`massFx.effects.${kind}`);
          const kindRows = rows.filter((row) => row.effect.type === kind);
          const addButton =
            maxMassFxInstances(kind) > 1 ? (
              <button
                type="button"
                className="tm-fx-row-add"
                disabled={!canAddMassFxEffect(style, kind)}
                onClick={() => onAdd(kind)}
                aria-label={t("massFx.addInstance", { name })}
                title={t("massFx.addInstance", { name })}
              >
                <Plus size={14} strokeWidth={2} aria-hidden />
              </button>
            ) : null;
          if (kindRows.length === 0) {
            return (
              <li key={kind} className="tm-fx-row is-off">
                <label className="tm-chk tm-fx-row-chk">
                  <input
                    type="checkbox"
                    checked={false}
                    onChange={() => onAdd(kind)}
                    aria-label={t("massFx.enableEffect", { name })}
                  />
                  <span className="tm-chk-ui" aria-hidden="true" />
                </label>
                <button type="button" className="tm-fx-row-name" onClick={() => onAdd(kind)}>
                  {name}
                </button>
              </li>
            );
          }
          return kindRows.map((row) => {
            const label =
              row.instances > 1
                ? t("massFx.effectInstance", { name, number: row.instance })
                : name;
            const selected = selectedRow?.index === row.index;
            return (
              <li
                key={`${kind}-${row.instance}`}
                className={`tm-fx-row${selected ? " is-on" : ""}${row.effect.enabled ? "" : " is-off"}`}
              >
                <label className="tm-chk tm-fx-row-chk">
                  <input
                    type="checkbox"
                    checked={row.effect.enabled}
                    onChange={(event) => onToggle(row.index, event.target.checked)}
                    aria-label={t("massFx.enableEffect", { name: label })}
                  />
                  <span className="tm-chk-ui" aria-hidden="true" />
                </label>
                <button
                  type="button"
                  className="tm-fx-row-name"
                  aria-current={selected ? "true" : undefined}
                  onClick={() => onSelect({ page: "effect", index: row.index })}
                >
                  {label}
                </button>
                {row.instance === row.instances ? addButton : null}
              </li>
            );
          });
        })}
      </ul>
      <div className="tm-fx-list-foot">
        <button
          type="button"
          className={footButton}
          disabled={!selectedRow || selectedRow.instance <= 1}
          onClick={() => selectedRow && onMove(selectedRow.index, -1)}
          aria-label={t("massFx.moveUp")}
          title={t("massFx.moveUp")}
        >
          <ArrowUp size={14} strokeWidth={2} aria-hidden />
        </button>
        <button
          type="button"
          className={footButton}
          disabled={!selectedRow || selectedRow.instance >= selectedRow.instances}
          onClick={() => selectedRow && onMove(selectedRow.index, 1)}
          aria-label={t("massFx.moveDown")}
          title={t("massFx.moveDown")}
        >
          <ArrowDown size={14} strokeWidth={2} aria-hidden />
        </button>
        <button
          type="button"
          className={footButton}
          disabled={!selectedRow}
          onClick={() => selectedRow && onRemove(selectedRow.index)}
          aria-label={t("massFx.removeEffect")}
          title={t("massFx.removeEffect")}
        >
          <Trash2 size={14} strokeWidth={2} aria-hidden />
        </button>
      </div>
    </div>
  );
}
