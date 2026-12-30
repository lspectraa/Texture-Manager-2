import { useCallback, useEffect, useState } from "react";
import { Layers, Redo2, RotateCcw, Shapes, SlidersHorizontal, Undo2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  MASS_FX_SPRITE_TYPES,
  addMassFxEffect,
  defaultMassFxEffect,
  hasMassFxSpriteType,
  massFxEffectRows,
  massFxStyleDoesSomething,
  moveMassFxEffect,
  removeMassFxEffect,
  updateMassFxEffect,
  type MassFxEffect,
  type MassFxEffectKind,
  type MassFxHistory,
  type MassFxHistoryAction,
  type MassFxOptions,
  type MassFxPixelArtMode,
  type MassFxStyle,
} from "../../domain/massFx";
import { isMobileShell } from "../../utils/platform";
import { SectionOrnaments } from "./chrome/SectionOrnaments";
import { ToolRailPortal } from "./chrome/ToolRailSlot";
import { ToolStatStrip } from "./chrome/ToolStatStrip";
import {
  ToolCheckboxField,
  ToolPage,
  ToolPathsSection,
  ToolSection,
  ToolSelectField,
} from "./layout";
import { BlendingEditor, EffectEditor } from "./massFx/EffectEditor";
import { EffectList, type MassFxSelection } from "./massFx/EffectList";
import { PreviewPane } from "./massFx/PreviewPane";
import { PickFolderFn } from "./types";

type MassFxToolPanelProps = {
  inputDir: string;
  outputDir: string;
  /** The style with its undo and redo steps. The shell keeps it while other tools are open. */
  history: MassFxHistory;
  onInputDirChange: (value: string) => void;
  onOutputDirChange: (value: string) => void;
  onHistory: (action: MassFxHistoryAction) => void;
  pickFolder: PickFolderFn;
};

const PIXEL_ART_MODES: readonly MassFxPixelArtMode[] = ["auto", "on", "off"];

/** Typing in a field has its own undo; everything else on the page undoes the style. */
function isTextEntry(target: EventTarget | null): boolean {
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

/** The first page worth opening: an effect that is switched on, else Blending Options. */
function initialSelection(style: MassFxStyle): MassFxSelection {
  const row = massFxEffectRows(style).find((entry) => entry.effect.enabled);
  return row ? { page: "effect", index: row.index } : { page: "blending" };
}

export function MassFxToolPanel({
  inputDir,
  outputDir,
  history,
  onInputDirChange,
  onOutputDirChange,
  onHistory,
  pickFolder,
}: MassFxToolPanelProps) {
  const { t } = useTranslation("tools");
  const options = history.present;
  const style = options.style;
  const [selection, setSelection] = useState<MassFxSelection>(() => initialSelection(style));
  const mobile = isMobileShell();

  const undo = useCallback(() => onHistory({ type: "undo" }), [onHistory]);
  const redo = useCallback(() => onHistory({ type: "redo" }), [onHistory]);
  const settle = useCallback(() => onHistory({ type: "settle" }), [onHistory]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (!(event.ctrlKey || event.metaKey) || isTextEntry(event.target)) return;
      const key = event.key.toLowerCase();
      if (key === "z" && !event.shiftKey) {
        event.preventDefault();
        undo();
      } else if ((key === "z" && event.shiftKey) || key === "y") {
        event.preventDefault();
        redo();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [redo, undo]);

  const setOptions = (next: MassFxOptions, key?: string): void =>
    onHistory({ type: "set", options: next, key });
  const setStyle = (next: MassFxStyle, key?: string): void =>
    setOptions({ ...options, style: next }, key);

  const rows = massFxEffectRows(style);
  const selectedRow =
    selection.page === "effect" ? rows.find((row) => row.index === selection.index) : undefined;
  const enabledCount = style.effects.filter((effect) => effect.enabled).length;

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

  const toolbarButton = "tm-btn tm-btn-ghost tm-btn--sm";
  const toolbar = (
    <div className="tm-fx-toolbar" role="toolbar" aria-label={t("massFx.toolbarAria")}>
      <button
        type="button"
        className={toolbarButton}
        onClick={undo}
        disabled={history.past.length === 0}
        title={`${t("massFx.undoHint")} (${t("massFx.undoShortcut")})`}
      >
        <Undo2 size={14} strokeWidth={2} aria-hidden />
        {t("massFx.undo")}
      </button>
      <button
        type="button"
        className={toolbarButton}
        onClick={redo}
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

  const preview = <PreviewPane inputDir={inputDir} options={options} />;

  return (
    <ToolPage accent="amber" className="tm-fx-page">
      <ToolStatStrip
        stats={[
          { label: t("reports:stats.in"), value: inputDir },
          { label: t("reports:stats.out"), value: outputDir },
          { label: t("massFx.statEffects"), value: String(enabledCount) },
        ]}
      />
      <ToolPathsSection
        inputDir={inputDir}
        outputDir={outputDir}
        onInputDirChange={onInputDirChange}
        onOutputDirChange={onOutputDirChange}
        pickFolder={pickFolder}
        collapsible="closed"
      />
      <ToolSection
        title={t("massFx.spriteTypesTitle")}
        subtitle={t("massFx.spriteTypesDescription")}
        icon={Shapes}
        className="tm-fx-sprites-sec"
      >
        <div className="tm-fx-sprites">
          {MASS_FX_SPRITE_TYPES.map((type) => (
            <ToolCheckboxField
              key={type}
              label={t(`iconEditor:roles.${type}`)}
              hint={t(`massFx.spriteTypeHints.${type}`)}
              checked={options.spriteTypes[type]}
              onChange={(on) =>
                setOptions({ ...options, spriteTypes: { ...options.spriteTypes, [type]: on } })
              }
            />
          ))}
        </div>
        {hasMassFxSpriteType(options) ? null : (
          <p className="tm-fx-sprites-none" role="status">
            {t("massFx.spriteTypesNone")}
          </p>
        )}
      </ToolSection>
      <ToolSection
        title={t("massFx.styleTitle")}
        subtitle={t("massFx.styleDescription")}
        icon={Layers}
        className="tm-fx-style-sec"
      >
        {/* A drag or a run of typing is one undo step; letting go or leaving the field ends it. */}
        <div className="tm-fx-style" onPointerUp={settle} onBlur={settle}>
          {toolbar}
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
      </ToolSection>
      <ToolSection
        title={t("massFx.packOptions")}
        subtitle={t("massFx.packOptionsDescription")}
        icon={SlidersHorizontal}
        collapsible="closed"
      >
        <ToolCheckboxField
          label={t("massFx.scaleWithQuality")}
          hint={t("massFx.scaleWithQualityHint")}
          checked={options.scaleWithQuality}
          onChange={(scaleWithQuality) => setOptions({ ...options, scaleWithQuality })}
        />
        <ToolSelectField
          label={t("massFx.pixelArt")}
          hint={t("massFx.pixelArtHint")}
          value={options.pixelArt}
          variant="segmented"
          options={PIXEL_ART_MODES.map((mode) => ({
            value: mode,
            label: t(`massFx.pixelArtModes.${mode}`),
          }))}
          onChange={(pixelArt) =>
            setOptions({ ...options, pixelArt: pixelArt as MassFxPixelArtMode })
          }
        />
      </ToolSection>
      {mobile ? (
        <ToolSection
          title={t("massFx.preview.title")}
          hint={t("massFx.preview.description")}
          collapsible="open"
        >
          {preview}
        </ToolSection>
      ) : (
        // PC: the preview sits in the right column above the report, like Glow Maker's.
        <ToolRailPortal>
          <section className="tm-sec tm-glow-preview-sec tm-fx-preview-sec">
            <SectionOrnaments />
            <header className="tm-sec-h">
              <h3>{t("massFx.preview.title")}</h3>
              <p>{t("massFx.preview.description")}</p>
            </header>
            {preview}
          </section>
        </ToolRailPortal>
      )}
    </ToolPage>
  );
}
