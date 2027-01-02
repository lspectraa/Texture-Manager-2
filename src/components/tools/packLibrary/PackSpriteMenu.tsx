import { AppWindow, Download, ExternalLink, FolderSearch, Image } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { PackSpriteTile } from "../../../domain/packSprites";
import { DEFAULT_IMAGE_APP_ID, type ImageEditor } from "../../../services/tauriImageEditors";
import { basenameForDisplay } from "../../../utils/pathDisplay";
import { ContextMenu, type ContextMenuAnchor, type ContextMenuItem } from "../../ContextMenu";

type PackSpriteMenuProps = {
  tile: PackSpriteTile;
  anchor: ContextMenuAnchor;
  editors: ImageEditor[];
  preferredId: string;
  onOpenIn: (editorId: string) => void;
  onChooseApp: () => void;
  onSave: () => void;
  onClose: () => void;
};

/** The right-click menu of a sprite: open its image in another app, or save the sprite alone. */
export function PackSpriteMenu({
  tile,
  anchor,
  editors,
  preferredId,
  onOpenIn,
  onChooseApp,
  onSave,
  onClose,
}: PackSpriteMenuProps) {
  const { t } = useTranslation("tools");
  const preferred = editors.find(({ id }) => id === preferredId);
  const items: ContextMenuItem[] = [
    {
      key: "preferred",
      label: preferred
        ? t("packInstaller.openInApp", { app: preferred.name })
        : t("packInstaller.openInDefaultApp"),
      icon: ExternalLink,
      onSelect: () => onOpenIn(preferredId),
    },
    {
      key: "openIn",
      label: t("packInstaller.openIn"),
      icon: AppWindow,
      submenu: [
        ...editors.map(({ id, name }): ContextMenuItem => ({
          key: id,
          label: name,
          icon: Image,
          onSelect: () => onOpenIn(id),
        })),
        {
          key: DEFAULT_IMAGE_APP_ID,
          label: t("packInstaller.openInSystemApp"),
          icon: AppWindow,
          separatorBefore: editors.length > 0,
          onSelect: () => onOpenIn(DEFAULT_IMAGE_APP_ID),
        },
        {
          key: "choose",
          label: t("packInstaller.openInOther"),
          icon: FolderSearch,
          onSelect: onChooseApp,
        },
      ],
    },
    {
      key: "save",
      label: t("packInstaller.spriteSaveAction"),
      icon: Download,
      separatorBefore: true,
      onSelect: onSave,
    },
  ];
  return (
    <ContextMenu
      label={t("packInstaller.spriteMenuAria", { name: tile.label })}
      title={basenameForDisplay(tile.file)}
      note={tile.sheet === null ? undefined : t("packInstaller.openInWholeSheet")}
      items={items}
      anchor={anchor}
      onClose={onClose}
    />
  );
}
