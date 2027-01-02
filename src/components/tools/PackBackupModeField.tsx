import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { packToolOfBackup } from "../../config/packTools";
import type { AppSettingsView, PackBackupMode, PackBackupTool } from "../../domain/settings";
import { ToolSelectField } from "./layout";

/** The settings that say whether a tool saves a copy of the pack first. */
export type PackBackupSettings = Pick<
  AppSettingsView,
  "backupBeforePackChanges" | "packBackupModes"
>;

type PackBackupModeFieldProps = {
  tool: PackBackupTool;
  settings: PackBackupSettings;
  /** Instead of the name of the tool, where only one tool can be meant. */
  label?: string;
  hint?: string;
  disabled?: boolean;
  onChange: (tool: PackBackupTool, mode: PackBackupMode) => void;
};

/** Convert and Port have the names of the library, every other tool the one of the navigation. */
function backupToolLabel(
  tool: PackBackupTool,
  t: TFunction<["settings", "navigation"]>,
): string {
  if (tool === "convertToNewVersion" || tool === "porterSplitter") {
    return t(`packBackups.tools.${tool}`);
  }
  return t("packBackups.beforeTool", {
    tool: t(`navigation:tools.${packToolOfBackup(tool)}.label`),
  });
}

/** Whether one tool backs a pack up: as the general setting says, always or never. */
export function PackBackupModeField({
  tool,
  settings,
  label,
  hint,
  disabled = false,
  onChange,
}: PackBackupModeFieldProps) {
  const { t } = useTranslation(["settings", "navigation"]);
  const options: { value: PackBackupMode; label: string }[] = [
    {
      value: "default",
      // What following the setting means right now.
      label: settings.backupBeforePackChanges
        ? t("packBackups.modes.defaultOn")
        : t("packBackups.modes.defaultOff"),
    },
    { value: "on", label: t("packBackups.modes.on") },
    { value: "off", label: t("packBackups.modes.off") },
  ];
  return (
    <ToolSelectField
      variant="segmented"
      label={label ?? backupToolLabel(tool, t)}
      hint={hint}
      value={settings.packBackupModes[tool]}
      options={options}
      disabled={disabled}
      onChange={(mode) => onChange(tool, mode as PackBackupMode)}
    />
  );
}
