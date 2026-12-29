import { useState } from "react";
import { Copy } from "lucide-react";
import { useTranslation } from "react-i18next";
import { folderNameFromPackName } from "../../../domain/packInstaller";
import { ToolTextField } from "../layout";
import { PackLibraryDialog } from "./PackLibraryDialog";

type DuplicatePackDialogProps = {
  packTitle: string;
  onDuplicate: (name: string) => void;
  onCancel: () => void;
};

export function DuplicatePackDialog({
  packTitle,
  onDuplicate,
  onCancel,
}: DuplicatePackDialogProps) {
  const { t } = useTranslation("tools");
  const [name, setName] = useState(() =>
    t("packInstaller.libraryDuplicateDefaultName", { name: packTitle }),
  );
  return (
    <PackLibraryDialog
      title={t("packInstaller.libraryDuplicateTitle")}
      description={t("packInstaller.libraryDuplicateDescription", { name: packTitle })}
      confirmLabel={t("packInstaller.libraryDuplicateConfirm")}
      confirmIcon={Copy}
      confirmDisabled={!folderNameFromPackName(name)}
      onConfirm={() => onDuplicate(name.trim())}
      onCancel={onCancel}
    >
      <ToolTextField
        label={t("packInstaller.libraryDuplicateNameLabel")}
        value={name}
        onChange={setName}
      />
    </PackLibraryDialog>
  );
}
