import { useEffect, useMemo } from "react";
import { ImageOff } from "lucide-react";
import type { PackSpriteTile } from "../../../domain/packSprites";
import { usePackSpriteThumbs } from "../../../hooks/usePackSpriteThumbs";
import { useSpriteGridWindow } from "../../../hooks/useSpriteGridWindow";

type PackSpriteGridProps = {
  packDir: string;
  tiles: PackSpriteTile[];
  label: string;
};

export function PackSpriteGrid({ packDir, tiles, label }: PackSpriteGridProps) {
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
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
