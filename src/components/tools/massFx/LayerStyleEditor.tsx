import { useState } from "react";
import { Library, Redo2, RotateCcw, Undo2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  addMassFxEffect,
  defaultMassFxEffect,
  massFxEffectRows,
  massFxPatternInUse,
  massFxStyleDoesSomething,
  moveMassFxEffect,
  removeMassFxEffect,
  updateMassFxEffect,
  type FxTool,
  type MassFxEffect,
  type MassFxEffectKind,
  type MassFxHistoryAction,
  type MassFxOptions,
  type MassFxStyle,
} from "../../../domain/massFx";
import { useMissingPatterns } from "../../../hooks/useCustomPatterns";
import { BlendingEditor, EffectEditor } from "./EffectEditor";
import { EffectList, type MassFxSelection } from "./EffectList";
import { FxPageContext, FxToolContext } from "./fxTool";
import { SavedStylesDialog } from "./SavedStylesDialog";

/** Typing in a field has its own undo; everywhere else the shortcuts undo the style. */
export function isTextEntry(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  if (target.isContentEditable || target.tagName === "TEXTAREA") {
    return true;
  }
  if (target instanceof HTMLInputElement) {
    return !["range", "checkbox", "radio", "color", "button"].includes(target.type);
  }
  return false;
}

/** What a key press asks of the style's history: Ctrl+Z, Ctrl+Shift+Z or Ctrl+Y. */
export function massFxHistoryShortcut(
  event: Pick<KeyboardEvent, "ctrlKey" | "metaKey" | "shiftKey" | "key" | "target">,
): "undo" | "redo" | null {
  if (!(event.ctrlKey || event.metaKey) || isTextEntry(event.target)) {
    return null;
  }
  const key = event.key.toLowerCase();
  if (key === "z") {
    return event.shiftKey ? "redo" : "undo";
  }
  return key === "y" ? "redo" : null;
}

/** The first page worth opening: an effect that is switched on, else Blending Options. */
function initialSelection(style: MassFxStyle): MassFxSelection {
  const row = massFxEffectRows(style).find((entry) => entry.effect.enabled);
  return row ? { page: "effect", index: row.index } : { page: "blending" };
}

/** The options that hold the style, and whether there are steps to undo and to redo. */
export type LayerStyleHistory = {
  past: readonly unknown[];
  present: MassFxOptions;
  future: readonly unknown[];
};

type LayerStyleEditorProps = {
  history: LayerStyleHistory;
  onHistory: (action: MassFxHistoryAction) => void;
  /** Icon FX has smaller limits than Mass FX, and buttons beside its sliders. */
  tool?: FxTool;
};

/**
 * The Layer Style dialog: undo, redo, reset and the saved styles, the list of effects, and the page of the selected
 * one. Mass FX and Icon FX both show it.
 */
export function LayerStyleEditor({
  history,
  onHistory,
  tool = "massFx",
}: LayerStyleEditorProps) {
  const { t } = useTranslation("tools");
  const options = history.present;
  const style = options.style;
  const [selection, setSelection] = useState<MassFxSelection>(() => initialSelection(style));
  const [stylesOpen, setStylesOpen] = useState(false);

  const setStyle = (next: MassFxStyle, key?: string): void =>
    onHistory({ type: "set", options: { ...options, style: next }, key });

  const rows = massFxEffectRows(style);
  const selectedRow =
    selection.page === "effect" ? rows.find((row) => row.index === selection.index) : undefined;

  const addEffect = (kind: MassFxEffectKind): void => {
    const added = addMassFxEffect(style, kind);
    setStyle(added.style);
    if (added.index >= 0) {
      setSelection({ page: "effect", index: added.index });
    }
  };
  const removeEffect = (index: number): void => {
    setStyle(removeMassFxEffect(style, index));
    setSelection({ page: "blending" });
  };
  const moveEffect = (index: number, direction: -1 | 1): void => {
    const moved = moveMassFxEffect(style, index, direction);
    setStyle(moved.style);
    setSelection({ page: "effect", index: moved.index });
  };
  const toggleEffect = (index: number, enabled: boolean): void => {
    setStyle(updateMassFxEffect(style, index, { enabled }));
    if (enabled) {
      setSelection({ page: "effect", index });
    }
  };
  const resetEffect = (index: number, effect: MassFxEffect): void => {
    const fresh: MassFxEffect = { ...defaultMassFxEffect(effect.type), enabled: effect.enabled };
    setStyle(updateMassFxEffect(style, index, fresh));
  };

  const effectName = (row: (typeof rows)[number]): string => {
    const name = t(`massFx.effects.${row.effect.type}`);
    return row.instances > 1 ? t("massFx.effectInstance", { name, number: row.instance }) : name;
  };

  const missingPatterns = useMissingPatterns(style);
  const withoutPattern = rows.filter((row) => {
    const fill = massFxPatternInUse(row.effect);
    return fill?.pattern === "custom" && missingPatterns.includes(fill.customId);
  });

  const settle = (): void => onHistory({ type: "settle" });
  const toolbarButton = "tm-btn tm-btn-ghost tm-btn--sm";
  const toolbar = (
    <div className="tm-fx-toolbar" role="toolbar" aria-label={t("massFx.toolbarAria")}>
      <button
        type="button"
        className={toolbarButton}
        onClick={() => onHistory({ type: "undo" })}
        disabled={history.past.length === 0}
        title={`${t("massFx.undoHint")} (${t("massFx.undoShortcut")})`}
      >
        <Undo2 size={14} strokeWidth={2} aria-hidden />
        {t("massFx.undo")}
      </button>
      <button
        type="button"
        className={toolbarButton}
        onClick={() => onHistory({ type: "redo" })}
        disabled={history.future.length === 0}
        title={`${t("massFx.redoHint")} (${t("massFx.redoShortcut")})`}
      >
        <Redo2 size={14} strokeWidth={2} aria-hidden />
        {t("massFx.redo")}
      </button>
      <button
        type="button"
        className={toolbarButton}
        onClick={() => {
          onHistory({ type: "reset" });
          setSelection({ page: "blending" });
        }}
        disabled={!massFxStyleDoesSomething(style)}
        title={t("massFx.resetStyleHint")}
      >
        <RotateCcw size={14} strokeWidth={2} aria-hidden />
        {t("massFx.resetStyle")}
      </button>
      <button
        type="button"
        className={toolbarButton}
        aria-haspopup="dialog"
        onClick={() => setStylesOpen(true)}
        title={t("massFx.savedStyles.openHint")}
      >
        <Library size={14} strokeWidth={2} aria-hidden />
        {t("menuMaker.menuFx.styles")}
      </button>
    </div>
  );

  const editor = selectedRow ? (
    <div className="tm-fx-editor" key={`effect-${selectedRow.index}-${selectedRow.effect.type}`}>
      <header className="tm-fx-editor-head">
        <h4>{effectName(selectedRow)}</h4>
        <button
          type="button"
          className={toolbarButton}
          onClick={() => resetEffect(selectedRow.index, selectedRow.effect)}
        >
          {t("massFx.resetToDefault")}
        </button>
      </header>
      <div className="tm-fx-editor-body">
        <FxPageContext.Provider value={{ effectName: effectName(selectedRow), settle }}>
          <EffectEditor
            effect={selectedRow.effect}
            onChange={(patch, key) =>
              setStyle(
                updateMassFxEffect(style, selectedRow.index, patch),
                `effect:${selectedRow.index}:${key}`,
              )
            }
            globalLight={style.globalLight}
            onGlobalLight={(globalLight) => setStyle({ ...style, globalLight }, "globalLight")}
          />
        </FxPageContext.Provider>
      </div>
    </div>
  ) : (
    <div className="tm-fx-editor" key="blending">
      <header className="tm-fx-editor-head">
        <h4>{t("massFx.blendingOptions")}</h4>
      </header>
      <div className="tm-fx-editor-body">
        <BlendingEditor
          blending={style.blending}
          onChange={(patch, key) =>
            setStyle({ ...style, blending: { ...style.blending, ...patch } }, `blending:${key}`)
          }
          globalLight={style.globalLight}
          onGlobalLight={(globalLight) => setStyle({ ...style, globalLight }, "globalLight")}
        />
      </div>
    </div>
  );

  return (
    <FxToolContext.Provider value={tool}>
      {/* A drag or a run of typing is one undo step; letting go or leaving the field ends it. */}
      <div className="tm-fx-style" onPointerUp={settle} onBlur={settle}>
        {toolbar}
        {withoutPattern.length > 0 ? (
          <p className="tm-fx-missing-pattern" role="status">
            {t("massFx.customPatterns.missing", {
              effects: withoutPattern.map(effectName).join(", "),
            })}
          </p>
        ) : null}
        <div className="tm-fx-layout">
          <EffectList
            style={style}
            selection={selectedRow ? selection : { page: "blending" }}
            onSelect={setSelection}
            onToggle={toggleEffect}
            onAdd={addEffect}
            onRemove={removeEffect}
            onMove={moveEffect}
          />
          {editor}
        </div>
      </div>
      {stylesOpen ? (
        <SavedStylesDialog
          options={options}
          tool={tool}
          onApply={(next) => {
            onHistory({ type: "set", options: next, chosen: true });
            setSelection(initialSelection(next.style));
          }}
          onClose={() => setStylesOpen(false)}
        />
      ) : null}
    </FxToolContext.Provider>
  );
}
