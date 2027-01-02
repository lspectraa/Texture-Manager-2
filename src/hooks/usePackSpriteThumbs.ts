import { useEffect, useRef, useState } from "react";
import type { PackSpriteTile } from "../domain/packSprites";
import { loadPackSpriteThumbs } from "../services/tauriPackSprites";

/** Sprites per request. Small enough that a scroll does not wait long for its thumbs. */
const THUMB_BATCH = 48;
/** Thumbs that are kept (a few KB each). Older ones are loaded again when needed. */
const MAX_KEPT_THUMBS = 1200;

type PackSpriteThumb = {
  /** `null` marks a sprite that could not be read, so it is not asked for again. */
  image: string | null;
  /** The version of the pack it was drawn from. */
  version: number;
};

/**
 * Thumbs of the sprites on screen, by tile id. One request runs at a time and each asks for what
 * is on screen when it starts, so scrolling past sprites does not queue them. With a new
 * `version` the pack has changed: an old thumb stays until the new one is there.
 */
export function usePackSpriteThumbs(
  packDir: string,
  visible: PackSpriteTile[],
  version = 0,
): ReadonlyMap<string, PackSpriteThumb> {
  const [thumbs, setThumbs] = useState<ReadonlyMap<string, PackSpriteThumb>>(new Map());
  const inFlight = useRef(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (inFlight.current) {
      return;
    }
    const batch = visible
      .filter((tile) => thumbs.get(tile.id)?.version !== version)
      .slice(0, THUMB_BATCH);
    if (batch.length === 0) {
      return;
    }
    inFlight.current = true;
    void loadPackSpriteThumbs(
      packDir,
      batch.map(({ sheet, name }) => ({ sheet, name })),
    )
      .catch((): (string | null)[] => [])
      .then((loaded) => {
        inFlight.current = false;
        if (!mountedRef.current) {
          return;
        }
        setThumbs((current) => {
          const next = new Map(current);
          batch.forEach((tile, index) =>
            next.set(tile.id, { image: loaded[index] ?? null, version }),
          );
          for (const id of next.keys()) {
            if (next.size <= MAX_KEPT_THUMBS) {
              break;
            }
            next.delete(id);
          }
          return next;
        });
      });
  }, [packDir, thumbs, version, visible]);

  return thumbs;
}
