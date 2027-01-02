import { History } from "lucide-react";
import { useTranslation } from "react-i18next";
import { packToolOfBackup } from "../../../config/packTools";
import type { PreviousPackVersion } from "../../../domain/packInstaller";
import { PackLibraryDialog } from "./PackLibraryDialog";

type RestorePackDialogProps = {
  packTitle: string;
  version: PreviousPackVersion;
  onRestore: () => void;
  onCancel: () => void;
};

export function RestorePackDialog({
  packTitle,
  version,
  onRestore,
  onCancel,
}: RestorePackDialogProps) {
  const { t, i18n } = useTranslation(["tools", "navigation"]);
  const date = new Date(version.createdMs).toLocaleString(i18n.language, {
    dateStyle: "medium",
    timeStyle: "short",
  });
  const values = { name: packTitle, date };
  let description: string;
  switch (version.operation) {
    case "convertToNewVersion":
      description = t("packInstaller.libraryRestoreBeforeConvert", values);
      break;
    case "porterSplitter":
      description = t("packInstaller.libraryRestoreBeforePort", values);
      break;
    default:
      description = t("packInstaller.libraryRestoreBeforeTool", {
        ...values,
        tool: t(`navigation:tools.${packToolOfBackup(version.operation)}.label`),
      });
  }
  return (
    <PackLibraryDialog
      title={t("packInstaller.libraryRestoreTitle")}
      description={description}
      confirmLabel={t("packInstaller.libraryRestoreConfirm")}
      confirmIcon={History}
      danger
      onConfirm={onRestore}
      onCancel={onCancel}
    />
  );
}
