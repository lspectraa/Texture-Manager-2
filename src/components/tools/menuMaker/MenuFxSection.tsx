import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Library, Plus, RotateCcw } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  MASS_FX_EFFECT_ORDER,
  MASS_FX_STYLE_DEFAULTS,
  defaultMassFxEffect,
  type MassFxEffect,
  type MassFxEffectKind,
  type MassFxGlobalLight,
} from "../../../domain/massFx";
import {
  MENU_FX_TARGETS,
  MENU_MAKER_NONE,
  type MenuFxSlot,
  type MenuFxTarget,
} from "../../../domain/menuMaker";
import {
  countMenuMakerScopeFx,
  menuFxBlending,
  menuFxGlobalLight,
  menuFxRows,
  menuMakerFirstValue,
  menuMakerPart,
  menuMakerWithDefault,
  nextMenuFxSlot,
  type MenuFxRow,
  type MenuMakerProvenance,
  type MenuMakerSettingPath,
} from "../../../domain/menuMakerScopes";
import { SegmentedControl } from "../layout";
import { BlendingEditor, EffectEditor } from "../massFx/EffectEditor";
import { FxPageContext, FxToolContext } from "../massFx/fxTool";
import { buttonLabel, sourceLabel } from "./parts";
import { useMenuMaker } from "./studio";

/** How much of a page that was just opened is brought into view, in CSS pixels. */
const OPEN_PAGE_IN_VIEW = 260;

/** The row whose settings are open under it; null when every row is closed. */
type Page = "blending" | MenuFxSlot | null;

/**
 * Menu FX: the layer effects of one part of the buttons, the template or the symbol with its
 * label. Each effect is a setting of its own: a tick sets it at the scope on screen, an empty
 * box says "none" there, and Reset leaves it to the weaker scopes again. The pages are the ones
 * of Mass FX's Layer Style; the inspector is a narrow column, so a page opens under its row
 * instead of beside the list.
 */
export function MenuFxSection() {
  const { t } = useTranslation("tools");
  const studio = useMenuMaker();
  const { project, scope, members, editState, fxTarget, builtIn, resolving } = studio;
  const [page, setPage] = useState<Page>(null);
  const openNode = useRef<HTMLElement | null>(null);
  const opened = useRef<Page>(null);

  // A row that was just opened near the bottom is moved up until a good part of its settings
  // shows, never further than its own name: the list above stays in view where it can.
  useEffect(() => {
    const was = opened.current;
    opened.current = page;
    const node = openNode.current;
    const scroller = node?.closest(".tm-mm-inspector-body");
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

  const input = useMemo(
    () => (project ? { project, scope, state: editState, target: fxTarget, members, stale: resolving } : null),
    [project, scope, editState, fxTarget, members, resolving],
  );
  const rows = useMemo(() => (input ? menuFxRows(input) : []), [input]);
  if (!input || !project) {
    return null;
  }
  const blending = menuMakerWithDefault(menuFxBlending(input), MASS_FX_STYLE_DEFAULTS.blending);
  const light = menuMakerWithDefault(menuFxGlobalLight(input), MASS_FX_STYLE_DEFAULTS.globalLight);
  const stackPath = (target: MenuFxTarget): MenuMakerSettingPath => ["menuFx", target];
  const effectPath = (slot: MenuFxSlot): MenuMakerSettingPath => [...stackPath(fxTarget), "effects", slot];

  // The number beside each part: the settings this scope has in its stack.
  const changes = (target: MenuFxTarget): number => countMenuMakerScopeFx(project, scope, editState, target);

  const effectName = (row: Pick<MenuFxRow, "kind" | "instance">, instances: number): string => {
    const name = t(`massFx.effects.${row.kind}`);
    return instances > 1 || row.instance > 1 ? t("massFx.effectInstance", { name, number: row.instance }) : name;
  };

  /** A short word for where an effect comes from, beside its name. */
  const origin = (provenance: MenuMakerProvenance<unknown>): { state: string; text: string } => {
    const { local, source, mixed, pending } = provenance;
    if (local.kind === "set") {
      return { state: "set", text: t("menuMaker.provenance.setHere") };
    }
    if (local.kind === "none") {
      return { state: "none", text: t("menuMaker.provenance.noneHere") };
    }
    if (pending) {
      // Just reset: the engine still answers for the effect that was here a moment ago.
      return { state: "inherit", text: t("menuMaker.preview.updating") };
    }
    if (local.kind === "mixed" || mixed) {
      return { state: "mixed", text: t("menuMaker.provenance.mixed") };
    }
    if (!source) {
      return { state: "inherit", text: t("menuMaker.provenance.fromSeveral") };
    }
    return { state: "inherit", text: sourceLabel(t, builtIn, source) };
  };

  // An effect that is gone from the list, after an undo for one, leaves nothing open.
  const selected = page === null || page === "blending" ? undefined : rows.find((row) => row.slot === page);
  const shownPage: Page = selected ? page : page === "blending" ? "blending" : null;
  const open = (next: Exclude<Page, null>): void => setPage((now) => (now === next ? null : next));

  const setEffect = (slot: MenuFxSlot, effect: MassFxEffect, coalesce = false): void =>
    studio.edit(effectPath(slot), effect, coalesce);

  const toggle = (row: MenuFxRow, on: boolean): void => {
    if (!on) {
      studio.edit(effectPath(row.slot), MENU_MAKER_NONE);
      return;
    }
    // Ticked: the effect is set here, as the weaker scopes have it or with the defaults. Of
    // several buttons that differ, all get what the first one has.
    const base =
      row.provenance.value ?? menuMakerFirstValue(row.provenance)?.value ?? defaultMassFxEffect(row.kind);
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
  // A part of the light the buttons do not share is not a number: its slider says "mixed".
  const angle = menuMakerPart(light, (value) => value.angle);
  const altitude = menuMakerPart(light, (value) => value.altitude);
  const lightValue: MassFxGlobalLight = {
    angle: angle.mixed ? Number.NaN : (angle.value ?? MASS_FX_STYLE_DEFAULTS.globalLight.angle),
    altitude: altitude.mixed ? Number.NaN : (altitude.value ?? MASS_FX_STYLE_DEFAULTS.globalLight.altitude),
  };
  const setLight = (next: MassFxGlobalLight): void =>
    studio.editEach<MassFxGlobalLight>(
      [...stackPath(fxTarget), "globalLight"],
      light,
      (now) => {
        const own = now ?? MASS_FX_STYLE_DEFAULTS.globalLight;
        return {
          angle: Number.isNaN(next.angle) ? own.angle : next.angle,
          altitude: Number.isNaN(next.altitude) ? own.altitude : next.altitude,
        };
      },
      true,
    );
  const fxPage = (name: string) => ({
    effectName: name,
    settle: studio.settle,
    mixed: t("menuMaker.provenance.mixedValue"),
  });

  /**
   * In place of settings that differ between the buttons: none of their values is shown as if it
   * were the one, and a button gives them all those of the first, to go on from there.
   */
  const mixedPage = <T,>(provenance: MenuMakerProvenance<T>, path: MenuMakerSettingPath): ReactNode => {
    const first = menuMakerFirstValue(provenance);
    return (
      <div className="tm-mm-mixed-page">
        <p className="tm-mm-hint">{t("menuMaker.menuFx.mixedEffect")}</p>
        {first ? (
          <button
            type="button"
            className="tm-btn tm-btn-ghost tm-btn--sm"
            onClick={() => studio.edit(path, first.value)}
          >
            {t("menuMaker.menuFx.mixedUse", { name: buttonLabel(first.name) })}
          </button>
        ) : null}
      </div>
    );
  };

  const keepOpenNode = (node: HTMLElement | null): void => {
    openNode.current = node;
  };

  /** The settings of an effect, under its row. */
  const effectPage = (row: MenuFxRow, label: string): ReactNode => (
    <li className="tm-mm-fx-open" key={`${row.slot}:page`} ref={keepOpenNode}>
      <div className="tm-fx-editor tm-mm-fx-editor">
        {overridden(row.provenance)}
        {row.provenance.value ? (
          <div className="tm-fx-editor-body">
            <FxPageContext.Provider value={fxPage(label)}>
              <EffectEditor
                effect={row.provenance.value}
                onChange={(patch) =>
                  setEffect(row.slot, { ...row.provenance.value, ...patch, type: row.kind } as MassFxEffect, true)
                }
                globalLight={lightValue}
                onGlobalLight={setLight}
              />
            </FxPageContext.Provider>
          </div>
        ) : row.provenance.mixed ? (
          mixedPage(row.provenance, effectPath(row.slot))
        ) : (
          <p className="tm-mm-hint">{t("menuMaker.menuFx.noneEffect")}</p>
        )}
      </div>
    </li>
  );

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
              setPage(null);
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
          <div
            className={`tm-fx-row tm-mm-fx-row${shownPage === "blending" ? " is-on" : ""}`}
            data-fx-slot="blending"
            data-provenance={blendingOrigin.state}
          >
            <button
              type="button"
              className="tm-fx-row-name"
              aria-expanded={shownPage === "blending"}
              onClick={() => open("blending")}
            >
              {t("massFx.blendingOptions")}
            </button>
            <span className={`tm-mm-fx-origin is-${blendingOrigin.state}`}>{blendingOrigin.text}</span>
            {blending.local.kind !== "inherit"
              ? resetButton([...stackPath(fxTarget), "blending"], t("massFx.blendingOptions"))
              : null}
          </div>
          {shownPage === "blending" ? (
            <div className="tm-mm-fx-open" ref={keepOpenNode}>
              <div className="tm-fx-editor tm-mm-fx-editor">
                {overridden(blending)}
                {blending.mixed ? (
                  mixedPage(blending, [...stackPath(fxTarget), "blending"])
                ) : (
                  <div className="tm-fx-editor-body">
                    <FxPageContext.Provider value={fxPage(t("massFx.blendingOptions"))}>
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
                )}
                <div className="tm-mm-set-meta" data-setting={`menuFx.${fxTarget}.globalLight`}>
                  <span className="tm-mm-set-origin">
                    {t("menuMaker.menuFx.globalLight")}:{" "}
                    <span className={`is-${lightOrigin.state}`}>{lightOrigin.text}</span>
                  </span>
                  {light.local.kind !== "inherit"
                    ? resetButton([...stackPath(fxTarget), "globalLight"], t("menuMaker.menuFx.globalLight"))
                    : null}
                </div>
              </div>
            </div>
          ) : null}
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
              return kindRows.flatMap((row, index) => {
                const label = effectName(row, kindRows.length);
                const on = row.provenance.value?.enabled === true;
                const from = origin(row.provenance);
                const isOpen = shownPage === row.slot;
                return [
                  <li
                    key={row.slot}
                    className={`tm-fx-row tm-mm-fx-row${isOpen ? " is-on" : ""}${on ? "" : " is-off"}`}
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
                      aria-expanded={isOpen}
                      onClick={() => open(row.slot)}
                    >
                      {label}
                    </button>
                    <span className={`tm-mm-fx-origin is-${from.state}`}>{from.text}</span>
                    {row.provenance.local.kind !== "inherit" ? resetButton(effectPath(row.slot), label) : null}
                    {index === kindRows.length - 1 ? addButton : null}
                  </li>,
                  isOpen ? effectPage(row, label) : null,
                ];
              });
            })}
          </ul>
        </div>
      </div>
    </FxToolContext.Provider>
  );
}
