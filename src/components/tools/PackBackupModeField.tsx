import { useTranslation } from "react-i18next";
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
  hint?: string;
  disabled?: boolean;
  onChange: (tool: PackBackupTool, mode: PackBackupMode) => void;
};

/** Whether one library tool backs a pack up: as the general setting says, always or never. */
export function PackBackupModeField({
  tool,
  settings,
  hint,
  disabled = false,
  onChange,
}: PackBackupModeFieldProps) {
  const { t } = useTranslation("settings");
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
      label={t(`packBackups.tools.${tool}`)}
      hint={hint}
      value={settings.packBackupModes[tool]}
      options={options}
      disabled={disabled}
      onChange={(mode) => onChange(tool, mode as PackBackupMode)}
    />
  );
}
