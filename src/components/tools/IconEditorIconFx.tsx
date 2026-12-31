import { useId, type KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";
import type { MassFxHistoryAction, MassFxOptions } from "../../domain/massFx";
import { ToolCheckboxField } from "./layout";
import {
  LayerStyleEditor,
  massFxHistoryShortcut,
  type LayerStyleHistory,
} from "./massFx/LayerStyleEditor";
import { PixelArtField, SpriteTypeToggles } from "./massFx/StyleOptions";

type OnHistory = (action: MassFxHistoryAction) => void;

/**
 * The effects are part of the icon, so the shortcuts step through the edits of the icon here as
 * everywhere in the editor. The editor's own ones leave sliders and checkboxes out.
 */
const historyShortcuts =
  (onHistory: OnHistory) =>
  (event: KeyboardEvent<HTMLDivElement>): void => {
    const action = massFxHistoryShortcut(event.nativeEvent);
    if (action) {
      event.preventDefault();
      event.stopPropagation();
      onHistory({ type: action });
    }
  };

type IconFxControlsProps = {
  /** The style of Icon FX, with the undo and redo steps of the icon. */
  history: LayerStyleHistory;
  onHistory: OnHistory;
  /** The icon has a capsule, which the engine styles together with the extra sprites. */
  hasCapsule: boolean;
};

/** Icon FX: the controls of Mass FX for the one icon the editor has open. */
export function IconFxControls({ history, onHistory, hasCapsule }: IconFxControlsProps) {
  const { t } = useTranslation(["iconEditor", "tools"]);
  const headingId = useId();
  const options = history.present;
  const setOptions = (next: MassFxOptions): void => onHistory({ type: "set", options: next });

  return (
    <div className="tm-icon-fx" onKeyDown={historyShortcuts(onHistory)}>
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
        <LayerStyleEditor history={history} onHistory={onHistory} tool="iconFx" />
      </section>
      <PixelArtField options={options} onChange={setOptions} />
    </div>
  );
}

/** The one line above the switch. `error` carries what the engine said. */
export type IconFxNotice =
  | { kind: "noIcon" | "noEffect" | "noSpriteType" | "noSprites" | "appOnly" }
  | { kind: "off" | "drawing" | "unsaved" | "saved" }
  | { kind: "error"; detail: string };

type IconFxStatusProps = {
  notice: IconFxNotice;
  /** Width of the blocks when the icon was drawn as pixel art. */
  pixelArtBlock: number | null;
  /** Glow Maker draws the glow of this icon, and the style is set to go on glows. */
  hasGeneratedGlow: boolean;
  /** Whether the icon has the effects. */
  on: boolean;
  /** `false` while there is no icon, or no effect to put on it. */
  canSwitch: boolean;
  onSwitch: (on: boolean) => void;
  onHistory: OnHistory;
};

/**
 * What the effects are doing, and the switch that takes them off the icon and puts them back.
 * Stays in view while the controls scroll.
 */
export function IconFxStatus({
  notice,
  pixelArtBlock,
  hasGeneratedGlow,
  on,
  canSwitch,
  onSwitch,
  onHistory,
}: IconFxStatusProps) {
  const { t } = useTranslation(["iconEditor", "tools"]);
  const text = ((): string => {
    switch (notice.kind) {
      case "noSpriteType":
        return t("tools:massFx.spriteTypesNone");
      case "appOnly":
        return t("tools:massFx.preview.appOnly");
      case "error":
        return notice.detail || t("tools:massFx.preview.failed");
      default:
        return t(`iconFx.notices.${notice.kind}`);
    }
  })();

  return (
    <div className="tm-icon-fx-status" onKeyDown={historyShortcuts(onHistory)}>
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
      <ToolCheckboxField
        label={t("iconFx.onThisIcon")}
        checked={on}
        disabled={!canSwitch}
        onChange={onSwitch}
      />
    </div>
  );
}
