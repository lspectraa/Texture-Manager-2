import { useMemo, useState } from "react";
import { Library, Plus, RotateCcw } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  MASS_FX_EFFECT_ORDER,
  MASS_FX_STYLE_DEFAULTS,
  defaultMassFxEffect,
  type MassFxEffect,
  type MassFxEffectKind,
} from "../../../domain/massFx";
import {
  MENU_FX_TARGETS,
  MENU_MAKER_NONE,
  countMenuFxChanges,
  type MenuFxSlot,
  type MenuFxStack,
  type MenuFxTarget,
} from "../../../domain/menuMaker";
import {
  menuFxBlending,
  menuFxGlobalLight,
  menuFxRows,
  menuMakerScopeLayers,
  menuMakerStatePath,
  nextMenuFxSlot,
  readMenuMakerSetting,
  type MenuFxRow,
  type MenuMakerProvenance,
  type MenuMakerSettingPath,
} from "../../../domain/menuMakerScopes";
import { SegmentedControl } from "../layout";
import { BlendingEditor, EffectEditor } from "../massFx/EffectEditor";
import { FxPageContext, FxToolContext } from "../massFx/fxTool";
import { sourceLabel } from "./parts";
import { useMenuMaker } from "./studio";

type Page = "blending" | MenuFxSlot;

/**
 * Menu FX: the layer effects of one part of the buttons, the template or the symbol with its
 * label. Each effect is a setting of its own: a tick sets it at the scope on screen, an empty
 * box says "none" there, and Reset leaves it to the weaker scopes again. The pages are the ones
 * of Mass FX's Layer Style.
 */
export function MenuFxSection() {
  const { t } = useTranslation("tools");
  const studio = useMenuMaker();
  const { project, scope, members, editState, fxTarget, builtIn } = studio;
  const [page, setPage] = useState<Page>("blending");

  const input = useMemo(
    () => (project ? { project, scope, state: editState, target: fxTarget, members } : null),
    [project, scope, editState, fxTarget, members],
  );
  const rows = useMemo(() => (input ? menuFxRows(input) : []), [input]);
  if (!input || !project) {
    return null;
  }
  const blending = menuFxBlending(input);
  const light = menuFxGlobalLight(input);
  const stackPath = (target: MenuFxTarget): MenuMakerSettingPath => ["menuFx", target];
  const effectPath = (slot: MenuFxSlot): MenuMakerSettingPath => [...stackPath(fxTarget), "effects", slot];

  // The number beside each part: the settings this scope has in its stack.
  const changes = (target: MenuFxTarget): number =>
    menuMakerScopeLayers(project, scope).reduce(
      (total, layer) =>
        total +
        countMenuFxChanges(
          readMenuMakerSetting(layer, menuMakerStatePath(stackPath(target), editState)) as
            | MenuFxStack
            | undefined,
        ),
      0,
    );

  const effectName = (row: Pick<MenuFxRow, "kind" | "instance">, instances: number): string => {
    const name = t(`massFx.effects.${row.kind}`);
    return instances > 1 || row.instance > 1 ? t("massFx.effectInstance", { name, number: row.instance }) : name;
  };

  /** A short word for where an effect comes from, beside its name. */
  const origin = (provenance: MenuMakerProvenance<unknown>): { state: string; text: string } => {
    const { local, source, mixed } = provenance;
    if (local.kind === "set") {
      return { state: "set", text: t("menuMaker.provenance.setHere") };
    }
    if (local.kind === "none") {
      return { state: "none", text: t("menuMaker.provenance.noneHere") };
    }
    if (local.kind === "mixed" || mixed || !source) {
      return { state: "mixed", text: t("menuMaker.provenance.mixed") };
    }
    return { state: "inherit", text: sourceLabel(t, builtIn, source) };
  };

  const selected = page === "blending" ? undefined : rows.find((row) => row.slot === page);
  const shownPage: Page = selected ? page : "blending";

  const setEffect = (slot: MenuFxSlot, effect: MassFxEffect, coalesce = false): void =>
    studio.edit(effectPath(slot), effect, coalesce);

  const toggle = (row: MenuFxRow, on: boolean): void => {
    if (!on) {
      studio.edit(effectPath(row.slot), MENU_MAKER_NONE);
      return;
    }
    // Ticked: the effect is set here, as the weaker scopes have it or with the defaults.
    const base = row.provenance.value ?? defaultMassFxEffect(row.kind);
    setEffect(row.slot, { ...base, enabled: true });
    setPage(row.slot);
  };

  const add = (kind: MassFxEffectKind): void => {
    const slot = nextMenuFxSlot(rows, kind);
    if (slot) {
      setEffect(slot, { ...defaultMassFxEffect(kind), enabled: true });
      setPage(slot);
    }
  };

  const resetButton = (path: MenuMakerSettingPath, label: string) => (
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
  );

  const overridden = (provenance: MenuMakerProvenance<unknown>) =>
    provenance.overriddenBy.length > 0 ? (
      <button
        type="button"
        className="tm-mm-link tm-mm-set-over"
        onClick={() => studio.setSelection(provenance.overriddenBy)}
        title={t("menuMaker.provenance.overriddenHint")}
      >
        {t("menuMaker.provenance.overridden", { count: provenance.overriddenBy.length })}
      </button>
    ) : null;

  const blendingOrigin = origin(blending);
  const lightOrigin = origin(light);
  const blendingValue = blending.value ?? MASS_FX_STYLE_DEFAULTS.blending;
  const lightValue = light.value ?? MASS_FX_STYLE_DEFAULTS.globalLight;
  const setLight = (next: typeof lightValue): void =>
    studio.edit([...stackPath(fxTarget), "globalLight"], next, true);

  return (
    <FxToolContext.Provider value="massFx">
      <div className="tm-mm-fx" data-fx-target={fxTarget}>
        <div className="tm-mm-fx-top">
          <SegmentedControl
            aria-label={t("menuMaker.menuFx.targetAria")}
            value={fxTarget}
            options={MENU_FX_TARGETS.map((target) => ({
              value: target,
              label:
                changes(target) > 0
                  ? t("menuMaker.menuFx.targetCount", {
                      name: t(`menuMaker.menuFx.targets.${target}`),
                      count: changes(target),
                    })
                  : t(`menuMaker.menuFx.targets.${target}`),
            }))}
            onChange={(target) => {
              studio.setFxTarget(target);
              setPage("blending");
            }}
            className="tm-mm-seg"
          />
          <button
            type="button"
            className="tm-btn tm-btn-ghost tm-btn--sm"
            onClick={() => studio.openDialog({ type: "styles" })}
          >
            <Library size={14} strokeWidth={2} aria-hidden />
            {t("menuMaker.menuFx.styles")}
          </button>
        </div>
        <p className="tm-mm-hint">{t(`menuMaker.menuFx.targetHints.${fxTarget}`)}</p>

        <div className="tm-fx-list tm-mm-fx-list">
          <div className={`tm-fx-row tm-mm-fx-row${shownPage === "blending" ? " is-on" : ""}`}>
            <button
              type="button"
              className="tm-fx-row-name"
              aria-current={shownPage === "blending" ? "true" : undefined}
              onClick={() => setPage("blending")}
            >
              {t("massFx.blendingOptions")}
            </button>
            <span className={`tm-mm-fx-origin is-${blendingOrigin.state}`}>{blendingOrigin.text}</span>
          </div>
          <ul className="tm-fx-rows" aria-label={t("massFx.effectListAria")}>
            {MASS_FX_EFFECT_ORDER.map((kind) => {
              const kindRows = rows.filter((row) => row.kind === kind);
              const name = t(`massFx.effects.${kind}`);
              const free = nextMenuFxSlot(rows, kind);
              const addButton =
                free && kindRows.length > 0 ? (
                  <button
                    type="button"
                    className="tm-fx-row-add"
                    onClick={() => add(kind)}
                    aria-label={t("massFx.addInstance", { name })}
                    title={t("massFx.addInstance", { name })}
                  >
                    <Plus size={14} strokeWidth={2} aria-hidden />
                  </button>
                ) : null;
              if (kindRows.length === 0) {
                return (
                  <li key={kind} className="tm-fx-row tm-mm-fx-row is-off" data-fx-slot={kind}>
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
              return kindRows.map((row, index) => {
                const label = effectName(row, kindRows.length);
                const on = row.provenance.value?.enabled === true;
                const from = origin(row.provenance);
                return (
                  <li
                    key={row.slot}
                    className={`tm-fx-row tm-mm-fx-row${shownPage === row.slot ? " is-on" : ""}${on ? "" : " is-off"}`}
                    data-fx-slot={row.slot}
                    data-provenance={from.state}
                  >
                    <label className="tm-chk tm-fx-row-chk">
                      <input
                        type="checkbox"
                        checked={on}
                        ref={(node) => {
                          if (node) {
                            node.indeterminate = row.provenance.mixed;
                          }
                        }}
                        onChange={(event) => toggle(row, event.target.checked)}
                        aria-label={t("massFx.enableEffect", { name: label })}
                      />
                      <span className="tm-chk-ui" aria-hidden="true" />
                    </label>
                    <button
                      type="button"
                      className="tm-fx-row-name"
                      aria-current={shownPage === row.slot ? "true" : undefined}
                      onClick={() => setPage(row.slot)}
                    >
                      {label}
                    </button>
                    <span className={`tm-mm-fx-origin is-${from.state}`}>{from.text}</span>
                    {row.provenance.local.kind !== "inherit" ? resetButton(effectPath(row.slot), label) : null}
                    {index === kindRows.length - 1 ? addButton : null}
                  </li>
                );
              });
            })}
          </ul>
        </div>

        {selected ? (
          <div className="tm-fx-editor tm-mm-fx-editor" key={`${fxTarget}-${selected.slot}`}>
            <header className="tm-fx-editor-head">
              <h4>{effectName(selected, rows.filter((row) => row.kind === selected.kind).length)}</h4>
              <span className={`tm-mm-fx-origin is-${origin(selected.provenance).state}`}>
                {origin(selected.provenance).text}
              </span>
            </header>
            {overridden(selected.provenance)}
            {selected.provenance.value ? (
              <div className="tm-fx-editor-body">
                <FxPageContext.Provider
                  value={{
                    effectName: effectName(selected, rows.filter((row) => row.kind === selected.kind).length),
                    settle: studio.settle,
                  }}
                >
                  <EffectEditor
                    effect={selected.provenance.value}
                    onChange={(patch) =>
                      setEffect(
                        selected.slot,
                        { ...selected.provenance.value, ...patch, type: selected.kind } as MassFxEffect,
                        true,
                      )
                    }
                    globalLight={lightValue}
                    onGlobalLight={setLight}
                  />
                </FxPageContext.Provider>
              </div>
            ) : (
              <p className="tm-mm-hint">
                {selected.provenance.mixed
                  ? t("menuMaker.menuFx.mixedEffect")
                  : t("menuMaker.menuFx.noneEffect")}
              </p>
            )}
          </div>
        ) : (
          <div className="tm-fx-editor tm-mm-fx-editor" key={`${fxTarget}-blending`}>
            <header className="tm-fx-editor-head">
              <h4>{t("massFx.blendingOptions")}</h4>
              <span className={`tm-mm-fx-origin is-${blendingOrigin.state}`}>{blendingOrigin.text}</span>
              {blending.local.kind !== "inherit"
                ? resetButton([...stackPath(fxTarget), "blending"], t("massFx.blendingOptions"))
                : null}
            </header>
            {overridden(blending)}
            <div className="tm-fx-editor-body">
              <FxPageContext.Provider value={{ effectName: t("massFx.blendingOptions"), settle: studio.settle }}>
                <BlendingEditor
                  blending={blendingValue}
                  onChange={(patch) =>
                    studio.edit([...stackPath(fxTarget), "blending"], { ...blendingValue, ...patch }, true)
                  }
                  globalLight={lightValue}
                  onGlobalLight={setLight}
                />
              </FxPageContext.Provider>
            </div>
            <div className="tm-mm-set-meta" data-setting={`menuFx.${fxTarget}.globalLight`}>
              <span className="tm-mm-set-origin">
                {t("menuMaker.menuFx.globalLight")}: <span className={`is-${lightOrigin.state}`}>{lightOrigin.text}</span>
              </span>
              {light.local.kind !== "inherit"
                ? resetButton([...stackPath(fxTarget), "globalLight"], t("menuMaker.menuFx.globalLight"))
                : null}
            </div>
          </div>
        )}
      </div>
    </FxToolContext.Provider>
  );
}
