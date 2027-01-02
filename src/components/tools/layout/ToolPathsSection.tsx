import { FolderInput } from "lucide-react";
import { useTranslation } from "react-i18next";
import { basenameForDisplay, isAppSandboxPath } from "../../../utils/pathDisplay";
import { isMobileShell } from "../../../utils/platform";
import { ToolPackBackupField } from "../ToolPackBackupField";
import { PickFolderFn } from "../types";
import { FolderPathField } from "./FolderPathField";
import { ToolSection } from "./ToolSection";

type ToolPathsSectionProps = {
  inputDir: string;
  outputDir: string;
  onInputDirChange: (value: string) => void;
  onOutputDirChange: (value: string) => void;
  pickFolder: PickFolderFn;
  pickOutputFolder?: PickFolderFn;
  outputToolId?: string;
  inputPlaceholder?: string;
  outputPlaceholder?: string;
  mirrorOutputOnInputBrowse?: boolean;
  /** Android: collapse I/O behind a summary row (Glow Maker, Menu Recolor, Geode). */
  collapsible?: "open" | "closed";
};

export function ToolPathsSection({
  inputDir,
  outputDir,
  onInputDirChange,
  onOutputDirChange,
  pickFolder,
  pickOutputFolder,
  outputToolId: _outputToolId = "batch",
  inputPlaceholder = "C:/path/to/texturepack",
  outputPlaceholder = "C:/path/to/output",
  mirrorOutputOnInputBrowse = true,
  collapsible,
}: ToolPathsSectionProps) {
  const { t } = useTranslation("tools");

  const resolveInputFolder: PickFolderFn = (assign, options) => {
    // Prefer real filesystem paths on Android rather than sandbox imports.
    return pickFolder(assign, {
      ...options,
      importToSandbox: false,
    });
  };

  const resolveOutputFolder: PickFolderFn = (assign, options) => {
    if (pickOutputFolder) {
      return pickOutputFolder(assign, options);
    }
    // Prefer a real user-chosen folder (writable with all-files access on Android).
    return pickFolder(assign, {
      ...options,
      importToSandbox: false,
    });
  };

  const mobileShell = isMobileShell();
  const backup = <ToolPackBackupField outputDir={outputDir} />;

  return (
    <>
      <ToolSection
        title={t("common.sourceAndOutput")}
        subtitle={t("common.sourceAndOutputDescription")}
        icon={FolderInput}
        columns={2}
        collapsible={collapsible}
        hint={ioSummaryHint(inputDir, outputDir)}
      >
        <FolderPathField
          label={t("common.inputDirectory")}
          value={inputDir}
          onChange={onInputDirChange}
          pickFolder={resolveInputFolder}
          placeholder={inputPlaceholder}
          sandboxImported={isAppSandboxPath(inputDir)}
          onBrowse={(path) => {
            onInputDirChange(path);
            if (outputDir.trim()) {
              return;
            }
            if (mirrorOutputOnInputBrowse) {
              onOutputDirChange(path);
            }
          }}
        />
        <FolderPathField
          label={t("common.outputDirectory")}
          value={outputDir}
          onChange={onOutputDirChange}
          pickFolder={resolveOutputFolder}
          placeholder={outputPlaceholder}
          sandboxImported={isAppSandboxPath(outputDir)}
          // The mirroring note is the Output field's helper (mock `.fld-hint` rhythm).
          hint={t("common.outputMirroringNote")}
        />
        {mobileShell ? null : backup}
      </ToolSection>
      {/* On a phone the section can be closed, and this has to be seen before the tool runs. */}
      {mobileShell ? backup : null}
    </>
  );
}

/** "MyPack → MyPack-glow" summary for a collapsed I/O section; empty until a path is set. */
export function ioSummaryHint(inputDir: string, outputDir: string): string | undefined {
  const input = inputDir.trim() ? basenameForDisplay(inputDir) : "";
  const output = outputDir.trim() ? basenameForDisplay(outputDir) : "";
  if (!input && !output) {
    return undefined;
  }
  return `${input || "…"} → ${output || "…"}`;
}
