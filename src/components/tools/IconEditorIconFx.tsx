import { useId, type KeyboardEvent } from "react";
import { Check, WandSparkles } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { MassFxHistory, MassFxHistoryAction, MassFxOptions } from "../../domain/massFx";
import { ToolCheckboxField } from "./layout";
import { LayerStyleEditor, massFxHistoryShortcut } from "./massFx/LayerStyleEditor";
import { SpriteTypeToggles, StyleFitFields } from "./massFx/StyleOptions";

type IconFxControlsProps = {
  /** The style of Icon FX with its undo and redo steps, apart from the one of Mass FX. */
  history: MassFxHistory;
  onHistory: (action: MassFxHistoryAction) => void;
  /** The icon has a capsule, which the engine styles together with the extra sprites. */
  hasCapsule: boolean;
};

/** Icon FX: the controls of Mass FX for the one icon the editor has open. */
export function IconFxControls({ history, onHistory, hasCapsule }: IconFxControlsProps) {
  const { t } = useTranslation(["iconEditor", "tools"]);
  const headingId = useId();
  const options = history.present;
  const setOptions = (next: MassFxOptions): void => onHistory({ type: "set", options: next });

  // While the focus is on the style, the shortcuts step through the style. Everywhere else in the
  // editor, the Apply button included, they step through the edits of the icon.
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const action = massFxHistoryShortcut(event.nativeEvent);
    if (action) {
      event.preventDefault();
      event.stopPropagation();
      onHistory({ type: action });
    }
  };

  return (
    <div className="tm-icon-fx" onKeyDown={onKeyDown}>
      <section className="tm-icon-fx-sec" aria-labelledby={`${headingId}-sprites`}>
        <h4 id={`${headingId}-sprites`}>{t("tools:massFx.spriteTypesTitle")}</h4>
        <SpriteTypeToggles
          options={options}
          onChange={setOptions}
          compact
          labels={hasCapsule ? { extra: t("iconFx.extraAndCapsule") } : undefined}
        />
      </section>
      <section className="tm-icon-fx-sec" aria-labelledby={`${headingId}-style`}>
        <h4 id={`${headingId}-style`}>{t("tools:massFx.styleTitle")}</h4>
        <LayerStyleEditor history={history} onHistory={onHistory} />
      </section>
      <section className="tm-icon-fx-sec" aria-labelledby={`${headingId}-fit`}>
        <h4 id={`${headingId}-fit`}>{t("iconFx.fitTitle")}</h4>
        <StyleFitFields options={options} onChange={setOptions} />
      </section>
    </div>
  );
}

/** The one line above the Apply button. `error` carries what the engine said. */
export type IconFxNotice =
  | { kind: "noIcon" | "noEffect" | "noSpriteType" | "noSprites" | "appOnly" }
  | { kind: "drawing" | "previewing" | "previewOff" | "applied" | "iconChanged" }
  | { kind: "error"; detail: string };

type IconFxActionsProps = {
  notice: IconFxNotice;
  /** Width of the blocks when the icon was drawn as pixel art. */
  pixelArtBlock: number | null;
  /** Glow Maker draws the glow of this icon, and the style is set to go on glows. */
  hasGeneratedGlow: boolean;
  previewOn: boolean;
  onPreviewChange: (on: boolean) => void;
  canApply: boolean;
  isApplying: boolean;
  onApply: () => void;
};

/** Preview on or off, what is going on, and Apply. Stays in view while the controls scroll. */
export function IconFxActions({
  notice,
  pixelArtBlock,
  hasGeneratedGlow,
  previewOn,
  onPreviewChange,
  canApply,
  isApplying,
  onApply,
}: IconFxActionsProps) {
  const { t } = useTranslation(["iconEditor", "tools"]);
  const text = ((): string => {
    switch (notice.kind) {
      case "noSpriteType":
        return t("tools:massFx.spriteTypesNone");
      case "appOnly":
        return t("tools:massFx.preview.appOnly");
      case "drawing":
        return t("tools:massFx.preview.loading");
      case "error":
        return notice.detail || t("tools:massFx.preview.failed");
      default:
        return t(`iconFx.notices.${notice.kind}`);
    }
  })();

  return (
    <div className="tm-icon-fx-actions">
      <p
        className={`tm-icon-fx-notice${notice.kind === "error" ? " is-error" : ""}`}
        role="status"
      >
        {text}
        {pixelArtBlock !== null
          ? ` ${t("tools:massFx.preview.pixelArtNote", { block: pixelArtBlock })}`
          : ""}
        {hasGeneratedGlow ? ` ${t("iconFx.generatedGlow")}` : ""}
      </p>
      <div className="tm-icon-fx-actions-row">
        <ToolCheckboxField
          label={t("iconFx.showPreview")}
          checked={previewOn}
          onChange={onPreviewChange}
        />
        <button
          type="button"
          className="tm-btn tm-btn-primary tm-btn--sm tm-icon-fx-apply"
          disabled={!canApply}
          aria-busy={isApplying}
          title={t("iconFx.applyHint")}
          onClick={onApply}
        >
          {notice.kind === "applied" ? (
            <Check size={14} strokeWidth={2} aria-hidden />
          ) : (
            <WandSparkles size={14} strokeWidth={2} aria-hidden />
          )}
          {isApplying ? t("iconFx.applying") : t("iconFx.apply")}
        </button>
      </div>
    </div>
  );
}
