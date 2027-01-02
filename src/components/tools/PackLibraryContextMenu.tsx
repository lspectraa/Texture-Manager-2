import {
  Copy,
  FileArchive,
  FolderOpen,
  History,
  Images,
  Layers,
  Scissors,
  Send,
  Shuffle,
  Trash2,
  WandSparkles,
  type LucideIcon,
} from "lucide-react";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { packToolsFor } from "../../config/packTools";
import type { AppToolId } from "../../config/toolNavigation";
import type { InstalledPack } from "../../domain/packInstaller";
import { ContextMenu, type ContextMenuAnchor, type ContextMenuItem } from "../ContextMenu";
import { PATH_TOOL_ICON_MARKUP } from "../path/pathArt";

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
  anchor: ContextMenuAnchor;
  disabled?: boolean;
  mobileShell?: boolean;
  /** Only the list of tools, for the button of the selected pack. */
  toolsOnly?: boolean;
  onAction: (action: PackLibraryContextAction) => void;
  onSendToTool: (tool: AppToolId) => void;
  onClose: () => void;
};

const SEND_TO_TOOL_KEY = "sendToTool";

const MENU_ITEMS: {
  action: PackLibraryContextAction | typeof SEND_TO_TOOL_KEY;
  icon: LucideIcon;
  labelKey: string;
  danger?: boolean;
  desktopOnly?: boolean;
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
    desktopOnly: true,
  },
  {
    action: SEND_TO_TOOL_KEY,
    icon: Send,
    labelKey: "packInstaller.libraryActionSendToTool",
  },
  {
    action: "convert",
    icon: WandSparkles,
    labelKey: "packInstaller.libraryActionConvert",
    desktopOnly: true,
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

function toolItems(
  t: TFunction<["tools", "navigation"]>,
  mobileShell: boolean,
  disabled: boolean,
  onSendToTool: (tool: AppToolId) => void,
): ContextMenuItem[] {
  return packToolsFor(mobileShell).map(({ id }) => ({
    key: id,
    label: t(`navigation:tools.${id}.label`),
    iconMarkup: PATH_TOOL_ICON_MARKUP[id],
    disabled,
    onSelect: () => onSendToTool(id),
  }));
}

export function PackLibraryContextMenu({
  pack,
  anchor,
  disabled = false,
  mobileShell = false,
  toolsOnly = false,
  onAction,
  onSendToTool,
  onClose,
}: PackLibraryContextMenuProps) {
  const { t } = useTranslation(["tools", "navigation"]);
  const tools = toolItems(t, mobileShell, disabled, onSendToTool);
  const items = MENU_ITEMS.filter(
    (item) =>
      !(mobileShell && item.desktopOnly) && !(item.action === "restore" && !pack.previousVersion),
  ).map(({ action, icon, labelKey, danger }): ContextMenuItem => ({
    key: action,
    label: t(labelKey),
    icon,
    danger,
    disabled,
    ...(action === SEND_TO_TOOL_KEY
      ? { submenu: tools }
      : { onSelect: () => onAction(action) }),
  }));
  return (
    <ContextMenu
      label={t(
        toolsOnly ? "packInstaller.libraryActionSendToTool" : "packInstaller.libraryContextMenu",
      )}
      items={toolsOnly ? tools : items}
      anchor={anchor}
      drillIn={mobileShell}
      onClose={onClose}
    />
  );
}
