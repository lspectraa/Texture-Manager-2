import { History } from "lucide-react";
import { useTranslation } from "react-i18next";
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
  const { t, i18n } = useTranslation("tools");
  const date = new Date(version.createdMs).toLocaleString(i18n.language, {
    dateStyle: "medium",
    timeStyle: "short",
  });
  return (
    <PackLibraryDialog
      title={t("packInstaller.libraryRestoreTitle")}
      description={t(
        version.operation === "convertToNewVersion"
          ? "packInstaller.libraryRestoreBeforeConvert"
          : "packInstaller.libraryRestoreBeforePort",
        { name: packTitle, date },
      )}
      confirmLabel={t("packInstaller.libraryRestoreConfirm")}
      confirmIcon={History}
      danger
      onConfirm={onRestore}
      onCancel={onCancel}
    />
  );
}
