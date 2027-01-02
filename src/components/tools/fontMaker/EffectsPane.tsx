import { useEffect, useRef, useState } from "react";
import { ArrowDown, ArrowUp, Library, Plus, RotateCcw, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { countFontMakerEffects } from "../../../domain/fontMaker";
import {
  MASS_FX_EFFECT_ORDER,
  MASS_FX_STYLE_DEFAULTS,
  addMassFxEffect,
  canAddMassFxEffect,
  defaultMassFxEffect,
  massFxEffectRows,
  massFxPatternInUse,
  maxMassFxInstances,
  moveMassFxEffect,
  removeMassFxEffect,
  updateMassFxEffect,
  type MassFxEffect,
  type MassFxEffectKind,
  type MassFxEffectRow,
  type MassFxStyle,
} from "../../../domain/massFx";
import { useMissingPatterns } from "../../../hooks/useCustomPatterns";
import { BlendingEditor, EffectEditor } from "../massFx/EffectEditor";
import { FxPageContext, FxToolContext } from "../massFx/fxTool";
import { useFontMaker } from "./studio";

/** How much of a page that was just opened is brought into view, in CSS pixels. */
const OPEN_PAGE_IN_VIEW = 260;

/** The row whose settings are open under it: Blending Options, or an effect by its place. */
type Page = "blending" | { kind: MassFxEffectKind; instance: number } | null;

const isOpen = (page: Page, row: MassFxEffectRow): boolean =>
  page !== null && page !== "blending" && page.kind === row.effect.type && page.instance === row.instance;

/**
 * The right pane: the layer effects of the font being edited. They are the effects of Mass FX and
 * Menu Maker, with the same pages; a tick switches one on, its name opens its settings under its
 * row. A font has one stack of its own: there is nothing to inherit it from. "Saved Styles…" opens
 * the library those tools share (`FontStylesDialog`).
 */
export function EffectsPane() {
  const { t } = useTranslation("tools");
  const studio = useFontMaker();
  const { entry } = studio;
  const [page, setPage] = useState<Page>(null);
  const openNode = useRef<HTMLElement | null>(null);
  const opened = useRef<Page>(null);
  const slot = entry?.slot ?? null;

  // Another font has its own effects: none of its rows is open at first.
  useEffect(() => setPage(null), [slot]);

  // A row that was just opened near the bottom is moved up until a good part of its settings
  // shows, never further than its own name: the list above stays in view where it can.
  useEffect(() => {
    const was = opened.current;
    opened.current = page;
    const node = openNode.current;
    const scroller = node?.closest(".tm-fm-pane-body");
    const row = node?.previousElementSibling;
    if (page === null || page === was || !node || !row || !(scroller instanceof HTMLElement)) {
      return;
    }
    const frame = scroller.getBoundingClientRect();
    const box = node.getBoundingClientRect();
    const missing = Math.min(box.height, OPEN_PAGE_IN_VIEW) - (frame.bottom - box.top);
    if (missing > 0) {
      scroller.scrollTop += Math.min(missing + 8, row.getBoundingClientRect().top - frame.top - 4);
    }
  }, [page]);

  const style = entry?.style;
  const missingPatterns = useMissingPatterns(style ?? MASS_FX_STYLE_DEFAULTS);
  if (!entry || !style) {
    return null;
  }
  const rows = massFxEffectRows(style);
  const setStyle = (next: MassFxStyle, key?: string): void => studio.edit({ style: next }, key);
  const keepOpenNode = (node: HTMLElement | null): void => {
    openNode.current = node;
  };
  const toggle = (next: Exclude<Page, null>): void =>
    setPage((current) =>
      current !== null && JSON.stringify(current) === JSON.stringify(next) ? null : next,
    );

  const effectName = (row: MassFxEffectRow): string => {
    const name = t(`massFx.effects.${row.effect.type}`);
    return row.instances > 1 ? t("massFx.effectInstance", { name, number: row.instance }) : name;
  };

  const add = (kind: MassFxEffectKind): void => {
    const added = addMassFxEffect(style, kind);
    setStyle(added.style);
    if (added.index >= 0) {
      const row = massFxEffectRows(added.style).find((entryRow) => entryRow.index === added.index);
      setPage(row ? { kind, instance: row.instance } : null);
    }
  };
  const switchOn = (row: MassFxEffectRow, enabled: boolean): void => {
    setStyle(updateMassFxEffect(style, row.index, { enabled }));
    if (enabled) {
      setPage({ kind: row.effect.type, instance: row.instance });
    }
  };
  const move = (row: MassFxEffectRow, direction: -1 | 1): void => {
    const moved = moveMassFxEffect(style, row.index, direction);
    setStyle(moved.style);
    setPage({ kind: row.effect.type, instance: row.instance + direction });
  };
  const remove = (row: MassFxEffectRow): void => {
    setStyle(removeMassFxEffect(style, row.index));
    setPage(null);
  };
  const reset = (row: MassFxEffectRow): void => {
    const fresh: MassFxEffect = { ...defaultMassFxEffect(row.effect.type), enabled: row.effect.enabled };
    setStyle(updateMassFxEffect(style, row.index, fresh));
  };

  const withoutPattern = rows.filter((row) => {
    const fill = massFxPatternInUse(row.effect);
    return fill?.pattern === "custom" && missingPatterns.includes(fill.customId);
  });
  const small = "tm-btn tm-btn-ghost tm-btn--sm";
  const blendingOpen = page === "blending";

  const effectPage = (row: MassFxEffectRow) => (
    <li className="tm-mm-fx-open" key={`${row.effect.type}-${row.instance}:page`} ref={keepOpenNode}>
      <div className="tm-fx-editor tm-mm-fx-editor">
        <div className="tm-fm-fx-tools">
          <button type="button" className={small} onClick={() => reset(row)}>
            <RotateCcw size={13} strokeWidth={2} aria-hidden />
            {t("massFx.resetToDefault")}
          </button>
          {row.instances > 1 ? (
            <>
              <button
                type="button"
                className={`${small} tm-fm-icon-btn`}
                disabled={row.instance <= 1}
                onClick={() => move(row, -1)}
                aria-label={t("massFx.moveUp")}
                title={t("massFx.moveUp")}
              >
                <ArrowUp size={14} strokeWidth={2} aria-hidden />
              </button>
              <button
                type="button"
                className={`${small} tm-fm-icon-btn`}
                disabled={row.instance >= row.instances}
                onClick={() => move(row, 1)}
                aria-label={t("massFx.moveDown")}
                title={t("massFx.moveDown")}
              >
                <ArrowDown size={14} strokeWidth={2} aria-hidden />
              </button>
              <button
                type="button"
                className={`${small} tm-fm-icon-btn`}
                onClick={() => remove(row)}
                aria-label={t("massFx.removeEffect")}
                title={t("massFx.removeEffect")}
              >
                <Trash2 size={14} strokeWidth={2} aria-hidden />
              </button>
            </>
          ) : null}
        </div>
        <div className="tm-fx-editor-body">
          <FxPageContext.Provider value={{ effectName: effectName(row), settle: studio.settle }}>
            <EffectEditor
              effect={row.effect}
              onChange={(patch, key) =>
                setStyle(updateMassFxEffect(style, row.index, patch), `effect:${row.index}:${key}`)
              }
              globalLight={style.globalLight}
              onGlobalLight={(globalLight) => setStyle({ ...style, globalLight }, "globalLight")}
            />
          </FxPageContext.Provider>
        </div>
      </div>
    </li>
  );

  return (
    <aside className="tm-fm-pane tm-fm-effects" aria-label={t("fontMaker.effects.title")} data-effects-of={entry.slot}>
      <header className="tm-fm-pane-head">
        <h3>{t("fontMaker.effects.title")}</h3>
        <span className="tm-fm-pane-sub" data-effects-on={countFontMakerEffects(style)}>
          {t("fontMaker.effects.on", { slot: entry.slot, count: countFontMakerEffects(style) })}
        </span>
      </header>
      <FxToolContext.Provider value="massFx">
        {/* A drag or a run of typing is one undo step; letting go or leaving the field ends it. */}
        <div className="tm-fm-pane-body" onPointerUp={studio.settle} onBlur={studio.settle}>
          {/* The styles saved by name: the library Mass FX, Icon FX and Menu Maker share. */}
          <div className="tm-fm-fx-tools">
            <button
              type="button"
              className={small}
              data-effects="styles"
              aria-haspopup="dialog"
              onClick={() => studio.openDialog({ type: "styles" })}
              title={t("massFx.savedStyles.openHint")}
            >
              <Library size={13} strokeWidth={2} aria-hidden />
              {t("menuMaker.menuFx.styles")}
            </button>
          </div>
          {withoutPattern.length > 0 ? (
            <p className="tm-fx-missing-pattern" role="status">
              {t("massFx.customPatterns.missing", { effects: withoutPattern.map(effectName).join(", ") })}
            </p>
          ) : null}
          <div className="tm-fx-list tm-mm-fx-list">
            <div className={`tm-fx-row tm-mm-fx-row tm-fx-row--page${blendingOpen ? " is-on" : ""}`} data-fx-row="blending">
              <button
                type="button"
                className="tm-fx-row-name"
                aria-expanded={blendingOpen}
                onClick={() => toggle("blending")}
              >
                {t("massFx.blendingOptions")}
              </button>
            </div>
            {blendingOpen ? (
              <div className="tm-mm-fx-open" ref={keepOpenNode}>
                <div className="tm-fx-editor tm-mm-fx-editor">
                  <div className="tm-fx-editor-body">
                    <FxPageContext.Provider
                      value={{ effectName: t("massFx.blendingOptions"), settle: studio.settle }}
                    >
                      <BlendingEditor
                        blending={style.blending}
                        onChange={(patch, key) =>
                          setStyle({ ...style, blending: { ...style.blending, ...patch } }, `blending:${key}`)
                        }
                        globalLight={style.globalLight}
                        onGlobalLight={(globalLight) => setStyle({ ...style, globalLight }, "globalLight")}
                      />
                    </FxPageContext.Provider>
                  </div>
                </div>
              </div>
            ) : null}
            <ul className="tm-fx-rows" aria-label={t("massFx.effectListAria")}>
              {MASS_FX_EFFECT_ORDER.map((kind) => {
                const kindRows = rows.filter((row) => row.effect.type === kind);
                const name = t(`massFx.effects.${kind}`);
                const addButton =
                  maxMassFxInstances(kind) > 1 && kindRows.length > 0 ? (
                    <button
                      type="button"
                      className="tm-fx-row-add"
                      disabled={!canAddMassFxEffect(style, kind)}
                      onClick={() => add(kind)}
                      aria-label={t("massFx.addInstance", { name })}
                      title={t("massFx.addInstance", { name })}
                    >
                      <Plus size={14} strokeWidth={2} aria-hidden />
                    </button>
                  ) : null;
                if (kindRows.length === 0) {
                  return (
                    <li key={kind} className="tm-fx-row tm-mm-fx-row is-off" data-fx-row={kind}>
                      <label className="tm-chk tm-fx-row-chk">
                        <input
                          type="checkbox"
                          checked={false}
                          onChange={() => add(kind)}
                          aria-label={t("massFx.enableEffect", { name })}
                        />
                        <span className="tm-chk-ui" aria-hidden="true" />
                      </label>
                      <button type="button" className="tm-fx-row-name" onClick={() => add(kind)}>
                        {name}
                      </button>
                    </li>
                  );
                }
                return kindRows.flatMap((row) => {
                  const label = effectName(row);
                  const open = isOpen(page, row);
                  return [
                    <li
                      key={`${kind}-${row.instance}`}
                      className={`tm-fx-row tm-mm-fx-row${open ? " is-on" : ""}${row.effect.enabled ? "" : " is-off"}`}
                      data-fx-row={kind}
                    >
                      <label className="tm-chk tm-fx-row-chk">
                        <input
                          type="checkbox"
                          checked={row.effect.enabled}
                          onChange={(event) => switchOn(row, event.target.checked)}
                          aria-label={t("massFx.enableEffect", { name: label })}
                        />
                        <span className="tm-chk-ui" aria-hidden="true" />
                      </label>
                      <button
                        type="button"
                        className="tm-fx-row-name"
                        aria-expanded={open}
                        onClick={() => toggle({ kind, instance: row.instance })}
                      >
                        {label}
                      </button>
                      {row.instance === row.instances ? addButton : null}
                    </li>,
                    open ? effectPage(row) : null,
                  ];
                });
              })}
            </ul>
          </div>
          <p className="tm-fld-hint">{t("fontMaker.effects.hint")}</p>
        </div>
      </FxToolContext.Provider>
    </aside>
  );
}
