import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { Download, ImageOff } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { PackSpriteTile } from "../../../domain/packSprites";
import { usePackSpriteThumbs } from "../../../hooks/usePackSpriteThumbs";
import { useSpriteGridWindow } from "../../../hooks/useSpriteGridWindow";
import {
  contextMenuAtElement,
  contextMenuAtPointer,
  isContextMenuKey,
  type ContextMenuAnchor,
} from "../../ContextMenu";

type PackSpriteGridProps = {
  packDir: string;
  /** Goes up when the files of the pack changed, so that the pictures are loaded again. */
  packVersion: number;
  tiles: PackSpriteTile[];
  /** Names the search and sheet that `tiles` are for. Another one starts at its first match. */
  viewKey: string;
  label: string;
  onSave: (tile: PackSpriteTile) => void;
  /** Without it, as on a phone, the save button is all a sprite has. */
  onOpenMenu?: (tile: PackSpriteTile, anchor: ContextMenuAnchor) => void;
};

export function PackSpriteGrid({
  packDir,
  packVersion,
  tiles,
  viewKey,
  label,
  onSave,
  onOpenMenu,
}: PackSpriteGridProps) {
  const { t } = useTranslation("tools");
  const {
    scrollerRef,
    onScroll,
    startIndex,
    endIndex,
    spacerStyle,
    windowStyle,
    columns,
    pageRows,
    firstVisibleIndex,
    scrollToIndex,
  } = useSpriteGridWindow(tiles.length);
  const visible = useMemo(
    () => tiles.slice(startIndex, endIndex),
    [endIndex, startIndex, tiles],
  );
  const thumbs = usePackSpriteThumbs(packDir, visible, packVersion);
  /** The tile that Tab reaches and the arrow keys start from. */
  const [activeIndex, setActiveIndex] = useState(0);
  const focusNextRef = useRef<number | null>(null);

  useEffect(() => {
    if (scrollerRef.current) {
      scrollerRef.current.scrollTop = 0;
    }
    setActiveIndex(0);
  }, [scrollerRef, viewKey]);

  // A tile can only get the focus after the row that it is in was rendered.
  useLayoutEffect(() => {
    const index = focusNextRef.current;
    const tile =
      index === null
        ? null
        : scrollerRef.current?.querySelector<HTMLElement>(`[data-tile-index="${index}"]`);
    if (tile) {
      focusNextRef.current = null;
      tile.focus({ preventScroll: true });
    }
  });

  // Only a few rows are in the page. When the active tile is not, Tab goes to the first one shown.
  const tabStop =
    activeIndex >= startIndex && activeIndex < endIndex ? activeIndex : firstVisibleIndex;

  /** Keys on a tile or on its save button. */
  const onCellKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>, index: number): void => {
    if (isContextMenuKey(event)) {
      event.preventDefault();
      onOpenMenu?.(tiles[index], contextMenuAtElement(event.target as HTMLElement));
      return;
    }
    const last = tiles.length - 1;
    const targets: Record<string, number> = {
      ArrowRight: index + 1,
      ArrowLeft: index - 1,
      ArrowDown: index + columns,
      ArrowUp: index - columns,
      PageDown: Math.min(last, index + columns * pageRows),
      PageUp: Math.max(0, index - columns * pageRows),
      Home: 0,
      End: last,
    };
    const target = targets[event.key];
    if (target === undefined) {
      return;
    }
    event.preventDefault();
    if (target < 0 || target > last || target === index) {
      return;
    }
    focusNextRef.current = target;
    setActiveIndex(target);
    scrollToIndex(target);
  };

  const tileClass = "tm-menu-recolor-tile tm-pack-sprite-tile";

  return (
    <div
      ref={scrollerRef}
      className="tm-menu-recolor-grid tm-pack-sprites-grid"
      onScroll={onScroll}
      role="region"
      aria-label={label}
      // With a menu, the tiles get the focus instead.
      tabIndex={onOpenMenu ? undefined : 0}
    >
      <div className="tm-menu-recolor-grid-spacer" style={spacerStyle}>
        <div className="tm-menu-recolor-grid-window" style={windowStyle} role="list">
          {visible.map((tile, offset) => {
            const index = startIndex + offset;
            const image = thumbs.get(tile.id)?.image;
            const title = `${tile.label}\n${tile.source}`;
            const content = (
              <>
                {image ? (
                  <img className="tm-menu-recolor-thumb" src={image} alt="" draggable={false} />
                ) : (
                  <span className="tm-menu-recolor-thumb tm-pack-sprite-blank" aria-hidden>
                    {image === null ? <ImageOff size={20} strokeWidth={1.5} /> : null}
                  </span>
                )}
                <span className="tm-pack-sprite-name">{tile.label}</span>
                <span className="tm-pack-sprite-source">{tile.source}</span>
              </>
            );
            return (
              <div
                key={tile.id}
                role="listitem"
                className="tm-pack-sprite-cell"
                onKeyDown={onOpenMenu ? (event) => onCellKeyDown(event, index) : undefined}
                onContextMenu={
                  onOpenMenu
                    ? (event) => {
                        event.preventDefault();
                        event.stopPropagation();
                        // Also for a right-click on the save button, which hides again.
                        const opener = event.currentTarget.querySelector("button");
                        opener?.focus({ preventScroll: true });
                        onOpenMenu(tile, { ...contextMenuAtPointer(event), opener });
                      }
                    : undefined
                }
              >
                {onOpenMenu ? (
                  <button
                    type="button"
                    className={tileClass}
                    title={title}
                    tabIndex={index === tabStop ? 0 : -1}
                    data-tile-index={index}
                    aria-haspopup="menu"
                    onFocus={() => setActiveIndex(index)}
                    onClick={(event) => {
                      // A mouse click selects the sprite, like a file in a file manager. A click
                      // without a pointer comes from Enter, Space or a screen reader.
                      event.currentTarget.focus({ preventScroll: true });
                      if (event.detail === 0) {
                        onOpenMenu(tile, contextMenuAtElement(event.currentTarget));
                      }
                    }}
                  >
                    {content}
                  </button>
                ) : (
                  <div className={tileClass} title={title}>
                    {content}
                  </div>
                )}
                <button
                  type="button"
                  className="tm-pack-sprite-save"
                  title={t("packInstaller.spriteSaveAction")}
                  aria-label={t("packInstaller.spriteSaveAria", { name: tile.label })}
                  // With a menu, Tab goes from the active tile to its own save button only.
                  tabIndex={onOpenMenu && index !== tabStop ? -1 : 0}
                  onFocus={() => setActiveIndex(index)}
                  onClick={() => onSave(tile)}
                >
                  <Download size={15} aria-hidden />
                </button>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
