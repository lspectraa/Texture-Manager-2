import {
  Copy,
  FileArchive,
  FolderOpen,
  History,
  Images,
  Layers,
  Scissors,
  Shuffle,
  Trash2,
  WandSparkles,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import type { InstalledPack } from "../../domain/packInstaller";
import { PackContextMenuSurface } from "./packLibrary/PackContextMenuSurface";

export type PackLibraryContextAction =
  | "browseSprites"
  | "openFolder"
  | "convert"
  | "port"
  | "split"
  | "exportZip"
  | "duplicate"
  | "restore"
  | "applyToGame"
  | "delete";

type PackLibraryContextMenuProps = {
  pack: InstalledPack;
  x: number;
  y: number;
  disabled?: boolean;
  hideOpenFolder?: boolean;
  hideConvert?: boolean;
  onAction: (action: PackLibraryContextAction) => void;
  onClose: () => void;
};

const MENU_ITEMS: {
  action: PackLibraryContextAction;
  icon: typeof FolderOpen;
  labelKey: string;
  danger?: boolean;
}[] = [
  {
    action: "browseSprites",
    icon: Images,
    labelKey: "packInstaller.libraryActionBrowseSprites",
  },
  {
    action: "openFolder",
    icon: FolderOpen,
    labelKey: "packInstaller.libraryActionOpenFolder",
  },
  {
    action: "convert",
    icon: WandSparkles,
    labelKey: "packInstaller.libraryActionConvert",
  },
  {
    action: "port",
    icon: Shuffle,
    labelKey: "packInstaller.libraryActionPort",
  },
  {
    action: "split",
    icon: Scissors,
    labelKey: "packInstaller.libraryActionSplit",
  },
  {
    action: "exportZip",
    icon: FileArchive,
    labelKey: "packInstaller.libraryActionExportZip",
  },
  {
    action: "duplicate",
    icon: Copy,
    labelKey: "packInstaller.libraryActionDuplicate",
  },
  {
    action: "restore",
    icon: History,
    labelKey: "packInstaller.libraryActionRestore",
  },
  {
    action: "applyToGame",
    icon: Layers,
    labelKey: "packInstaller.libraryActionApplyToGame",
  },
  {
    action: "delete",
    icon: Trash2,
    labelKey: "packInstaller.libraryActionDelete",
    danger: true,
  },
];

export function PackLibraryContextMenu({
  pack,
  x,
  y,
  disabled = false,
  hideOpenFolder = false,
  hideConvert = false,
  onAction,
  onClose,
}: PackLibraryContextMenuProps) {
  const { t } = useTranslation("tools");

  return (
    <PackContextMenuSurface
      label={t("packInstaller.libraryContextMenu")}
      x={x}
      y={y}
      packId={pack.id}
      onClose={onClose}
    >
      {MENU_ITEMS.filter(
        (item) =>
          !(hideOpenFolder && item.action === "openFolder") &&
          !(hideConvert && item.action === "convert") &&
          !(item.action === "restore" && !pack.previousVersion),
      ).map((item) => {
        const Icon = item.icon;
        return (
          <button
            key={item.action}
            type="button"
            role="menuitem"
            className={`tm-pack-library-context-item${
              item.danger ? " tm-pack-library-context-item-danger" : ""
            }`}
            disabled={disabled}
            onClick={() => {
              onAction(item.action);
              onClose();
            }}
          >
            <Icon size={14} />
            <span>{t(item.labelKey)}</span>
          </button>
        );
      })}
    </PackContextMenuSurface>
  );
}
