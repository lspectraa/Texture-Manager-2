import { useCallback, useEffect, useMemo, useState } from "react";
import { Download, ImageOff } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { PackSpriteTile } from "../../../domain/packSprites";
import { usePackSpriteThumbs } from "../../../hooks/usePackSpriteThumbs";
import { useSpriteGridWindow } from "../../../hooks/useSpriteGridWindow";
import { isMobileShell } from "../../../utils/platform";
import { OverlayPortal } from "../../OverlayPortal";
import { PackContextMenuSurface } from "./PackContextMenuSurface";

type PackSpriteGridProps = {
  packDir: string;
  tiles: PackSpriteTile[];
  label: string;
  onSave: (tile: PackSpriteTile) => void;
};

export function PackSpriteGrid({ packDir, tiles, label, onSave }: PackSpriteGridProps) {
  const { t } = useTranslation("tools");
  const [menu, setMenu] = useState<{ tile: PackSpriteTile; x: number; y: number } | null>(null);
  const closeMenu = useCallback(() => setMenu(null), []);
  const { scrollerRef, onScroll, startIndex, endIndex, spacerStyle, windowStyle } =
    useSpriteGridWindow(tiles.length);
  const visible = useMemo(
    () => tiles.slice(startIndex, endIndex),
    [endIndex, startIndex, tiles],
  );
  const thumbs = usePackSpriteThumbs(packDir, visible);

  // A new search or sheet starts at its first match.
  useEffect(() => {
    if (scrollerRef.current) {
      scrollerRef.current.scrollTop = 0;
    }
  }, [scrollerRef, tiles]);

  return (
    <div
      ref={scrollerRef}
      className="tm-menu-recolor-grid tm-pack-sprites-grid"
      onScroll={onScroll}
      role="region"
      aria-label={label}
      tabIndex={0}
    >
      <div className="tm-menu-recolor-grid-spacer" style={spacerStyle}>
        <div className="tm-menu-recolor-grid-window" style={windowStyle} role="list">
          {visible.map((tile) => {
            const thumb = thumbs.get(tile.id);
            return (
              <div
                key={tile.id}
                className="tm-menu-recolor-tile tm-pack-sprite-tile"
                role="listitem"
                title={`${tile.label}\n${tile.source}`}
                // The Android shell shows the button on every tile instead.
                onContextMenu={
                  isMobileShell()
                    ? undefined
                    : (event) => {
                        event.preventDefault();
                        setMenu({ tile, x: event.clientX, y: event.clientY });
                      }
                }
              >
                {thumb ? (
                  <img className="tm-menu-recolor-thumb" src={thumb} alt="" draggable={false} />
                ) : (
                  <span className="tm-menu-recolor-thumb tm-pack-sprite-blank" aria-hidden>
                    {thumb === null ? <ImageOff size={20} strokeWidth={1.5} /> : null}
                  </span>
                )}
                <span className="tm-pack-sprite-name">{tile.label}</span>
                <span className="tm-pack-sprite-source">{tile.source}</span>
                <button
                  type="button"
                  className="tm-pack-sprite-save"
                  title={t("packInstaller.spriteSaveAction")}
                  aria-label={t("packInstaller.spriteSaveAria", { name: tile.label })}
                  onClick={() => onSave(tile)}
                >
                  <Download size={15} aria-hidden />
                </button>
              </div>
            );
          })}
        </div>
      </div>
      {menu ? (
        <OverlayPortal>
          <PackContextMenuSurface
            key={`${menu.tile.id}@${menu.x},${menu.y}`}
            label={t("packInstaller.spriteMenuAria", { name: menu.tile.label })}
            x={menu.x}
            y={menu.y}
            takeFocus
            onClose={closeMenu}
          >
            <button
              type="button"
              role="menuitem"
              className="tm-pack-library-context-item"
              onClick={() => {
                onSave(menu.tile);
                closeMenu();
              }}
            >
              <Download size={14} aria-hidden />
              <span>{t("packInstaller.spriteSaveAction")}</span>
            </button>
          </PackContextMenuSurface>
        </OverlayPortal>
      ) : null}
    </div>
  );
}
