import { createContext, useContext, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { PackBackupMode, PackBackupTool } from "../../domain/settings";
import { libraryPackOfFolder } from "../../services/tauriLibraryPacks";
import { basenameForDisplay } from "../../utils/pathDisplay";
import { PackBackupModeField, type PackBackupSettings } from "./PackBackupModeField";

/** The backup choice of the tool that is open. `App` runs the tools, so it provides this. */
export type ToolPackBackup = {
  /** `null` for a tool that leaves the files of the pack as they are. */
  tool: PackBackupTool | null;
  settings: PackBackupSettings;
  disabled: boolean;
  onChange: (tool: PackBackupTool, mode: PackBackupMode) => void;
};

export const ToolPackBackupContext = createContext<ToolPackBackup | null>(null);

/** Waits for a pause in the typing before the folder is looked up. */
const LOOKUP_DELAY_MS = 150;

function useLibraryPackOfFolder(dir: string): string | null {
  const [found, setFound] = useState<{ dir: string; pack: string | null } | null>(null);
  useEffect(() => {
    let cancelled = false;
    const timer = window.setTimeout(() => {
      libraryPackOfFolder(dir)
        .catch(() => null)
        .then((pack) => {
          if (!cancelled) {
            setFound({ dir, pack });
          }
        });
    }, LOOKUP_DELAY_MS);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [dir]);
  return found?.dir === dir ? found.pack : null;
}

/**
 * On a tool page whose output folder is in a pack of the library: says so, and whether the pack
 * is backed up before the tool runs. Nothing for any other folder, which has no backup.
 */
export function ToolPackBackupField({ outputDir }: { outputDir: string }) {
  const { t } = useTranslation("settings");
  const backup = useContext(ToolPackBackupContext);
  const pack = useLibraryPackOfFolder(backup ? outputDir : "");
  if (!backup || !pack) {
    return null;
  }
  const name = basenameForDisplay(pack);
  if (!backup.tool) {
    return (
      <p className="tm-fld-hint tm-tool-pack-backup" role="note">
        {t("packBackups.toolPage.notNeeded", { name })}
      </p>
    );
  }
  const mode = backup.settings.packBackupModes[backup.tool];
  const on = mode === "on" || (mode === "default" && backup.settings.backupBeforePackChanges);
  return (
    <div className="tm-tool-pack-backup">
      <PackBackupModeField
        tool={backup.tool}
        label={t("packBackups.toolPage.label")}
        settings={backup.settings}
        hint={t(on ? "packBackups.toolPage.on" : "packBackups.toolPage.off", { name })}
        disabled={backup.disabled}
        onChange={backup.onChange}
      />
    </div>
  );
}
