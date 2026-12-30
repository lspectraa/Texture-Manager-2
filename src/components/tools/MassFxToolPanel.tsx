import { useEffect } from "react";
import { Layers, Shapes, SlidersHorizontal } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { MassFxHistory, MassFxHistoryAction, MassFxOptions } from "../../domain/massFx";
import { isMobileShell } from "../../utils/platform";
import { SectionOrnaments } from "./chrome/SectionOrnaments";
import { ToolRailPortal } from "./chrome/ToolRailSlot";
import { ToolStatStrip } from "./chrome/ToolStatStrip";
import { ToolPage, ToolPathsSection, ToolSection } from "./layout";
import { LayerStyleEditor, massFxHistoryShortcut } from "./massFx/LayerStyleEditor";
import { PreviewPane } from "./massFx/PreviewPane";
import { SpriteTypeToggles, StyleFitFields } from "./massFx/StyleOptions";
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
  const mobile = isMobileShell();

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      const action = massFxHistoryShortcut(event);
      if (action) {
        event.preventDefault();
        onHistory({ type: action });
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onHistory]);

  const setOptions = (next: MassFxOptions): void => onHistory({ type: "set", options: next });
  const enabledCount = options.style.effects.filter((effect) => effect.enabled).length;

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
        <SpriteTypeToggles options={options} onChange={setOptions} />
      </ToolSection>
      <ToolSection
        title={t("massFx.styleTitle")}
        subtitle={t("massFx.styleDescription")}
        icon={Layers}
        className="tm-fx-style-sec"
      >
        <LayerStyleEditor history={history} onHistory={onHistory} />
      </ToolSection>
      <ToolSection
        title={t("massFx.packOptions")}
        subtitle={t("massFx.packOptionsDescription")}
        icon={SlidersHorizontal}
        collapsible="closed"
      >
        <StyleFitFields options={options} onChange={setOptions} />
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
