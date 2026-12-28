import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ALL_BANDS,
  applyColorRecipeToBytes,
  type ColorRecipe,
} from "../../../domain/menuRecolorColor";
import { isMobileShell } from "../../../utils/platform";
import type { DiscoveredSprite, SpriteOverride } from "../../../domain/menuRecolor";
import { effectiveRecolor } from "../../../domain/menuRecolor";
import { ToolCheckboxField } from "../layout";

const PREVIEW_BOX = 112;
const GRID_GAP = 8;
/** PC cells (Sprite grid A) vs Android cells (mock `.spr-grid`: 3 columns, ~96px). */
const GRID_DIMS = isMobileShell()
  ? { cellWidth: 92, rowHeight: 112, viewHeight: 420 }
  : { cellWidth: 128, rowHeight: 168, viewHeight: 520 };
const CELL_WIDTH = GRID_DIMS.cellWidth;
const ROW_HEIGHT = GRID_DIMS.rowHeight;
const ROW_STRIDE = ROW_HEIGHT + GRID_GAP;
const VIEW_HEIGHT = GRID_DIMS.viewHeight;
/** Extra rows above/below the viewport to prefetch thumbs. */
const OVERSCAN_ROWS = 3;
/** Rows that can be at least partly visible, whatever the scroll position inside a row. */
const VIEW_ROWS = Math.ceil(VIEW_HEIGHT / ROW_STRIDE) + 1;
/** Decoded previews that are kept (about 20 KB each). Others are decoded again when needed. */
const MAX_DECODED_PREVIEWS = 600;

type MenuRecolorGridProps = {
  sprites: DiscoveredSprite[];
  thumbs: Record<string, string>;
  includes: Record<string, boolean>;
  overrides: Record<string, SpriteOverride>;
  globalRecipe: ColorRecipe;
  selectedIds: ReadonlySet<string>;
  onToggleInclude: (id: string, included: boolean) => void;
  onSelect: (id: string, event: { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean }) => void;
  onNeedThumbs: (ids: string[]) => void;
  includeLabel: string;
  badgeLabel: (override: SpriteOverride | undefined) => string;
};

export function MenuRecolorGrid({
  sprites,
  thumbs,
  includes,
  overrides,
  globalRecipe,
  selectedIds,
  onToggleInclude,
  onSelect,
  onNeedThumbs,
  includeLabel,
  badgeLabel,
}: MenuRecolorGridProps) {
  const scrollerRef = useRef<HTMLDivElement>(null);
  /** First visible row. Scrolling inside a row does not need a render. */
  const [firstRow, setFirstRow] = useState(0);
  const [width, setWidth] = useState(640);
  const sourcesRef = useRef(new Map<string, ImageData>());
  const decodeInFlight = useRef(new Set<string>());
  const [, setSourceVersion] = useState(0);
  // Stable callbacks, so that a tile renders only when something it shows has changed.
  const handlersRef = useRef({ onToggleInclude, onSelect });
  handlersRef.current = { onToggleInclude, onSelect };
  const toggleInclude = useCallback<MenuRecolorGridProps["onToggleInclude"]>(
    (id, included) => handlersRef.current.onToggleInclude(id, included),
    [],
  );
  const select = useCallback<MenuRecolorGridProps["onSelect"]>(
    (id, event) => handlersRef.current.onSelect(id, event),
    [],
  );

  useEffect(() => {
    const node = scrollerRef.current;
    if (!node) {
      return;
    }
    const observer = new ResizeObserver(() => {
      setWidth(node.clientWidth);
    });
    observer.observe(node);
    setWidth(node.clientWidth);
    return () => observer.disconnect();
  }, []);

  const columns = Math.max(1, Math.floor((width + GRID_GAP) / (CELL_WIDTH + GRID_GAP)));
  const rowCount = Math.ceil(sprites.length / columns);
  const startRow = Math.max(0, firstRow - OVERSCAN_ROWS);
  const endRow = Math.min(rowCount, firstRow + VIEW_ROWS + OVERSCAN_ROWS);
  const startIndex = startRow * columns;
  const endIndex = Math.min(sprites.length, endRow * columns);
  const visible = sprites.slice(startIndex, endIndex);

  const visibleKey = visible.map((sprite) => sprite.id).join("\n");
  useEffect(() => {
    const ids = visibleKey.length === 0 ? [] : visibleKey.split("\n");
    const missing = ids.filter((id) => !thumbs[id]);
    if (missing.length > 0) {
      onNeedThumbs(missing);
    }
  }, [onNeedThumbs, thumbs, visibleKey]);

  const mountedRef = useRef(true);
  const bumpPending = useRef(false);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    const ids = visibleKey.length === 0 ? [] : visibleKey.split("\n");
    const sources = sourcesRef.current;
    if (sources.size > MAX_DECODED_PREVIEWS) {
      const shown = new Set(ids);
      for (const id of [...sources.keys()].filter((key) => !shown.has(key))) {
        sources.delete(id);
      }
    }
    const bump = () => {
      if (bumpPending.current) {
        return;
      }
      bumpPending.current = true;
      requestAnimationFrame(() => {
        bumpPending.current = false;
        if (mountedRef.current) {
          setSourceVersion((version) => version + 1);
        }
      });
    };

    for (const id of ids) {
      const url = thumbs[id];
      if (!url || sources.has(id) || decodeInFlight.current.has(id)) {
        continue;
      }
      decodeInFlight.current.add(id);
      // Kept even when other thumbnails arrive or the grid scrolls in the meantime: the id is in
      // flight, so nothing else decodes it.
      void decodeThumbToImageData(url)
        .then((imageData) => {
          decodeInFlight.current.delete(id);
          if (imageData && mountedRef.current) {
            sources.set(id, imageData);
            bump();
          }
        })
        .catch(() => {
          decodeInFlight.current.delete(id);
        });
    }
  }, [thumbs, visibleKey]);

  // The same text on every tile without an override, so it is translated once.
  const defaultBadge = badgeLabel(undefined);
  const topPad = startRow * ROW_STRIDE;
  const height = Math.max(ROW_STRIDE, rowCount * ROW_STRIDE);

  return (
    <div
      ref={scrollerRef}
      className="tm-menu-recolor-grid"
      onScroll={(event) =>
        setFirstRow(Math.max(0, Math.floor(event.currentTarget.scrollTop / ROW_STRIDE)))
      }
    >
      <div className="tm-menu-recolor-grid-spacer" style={{ height }}>
        <div
          className="tm-menu-recolor-grid-window"
          style={{
            transform: `translateY(${topPad}px)`,
            gridTemplateColumns: isMobileShell()
              ? `repeat(${columns}, minmax(0, 1fr))`
              : `repeat(${columns}, ${CELL_WIDTH}px)`,
          }}
        >
          {visible.map((sprite) => (
            <MenuRecolorTile
              key={sprite.id}
              sprite={sprite}
              thumbUrl={thumbs[sprite.id] ?? null}
              source={sourcesRef.current.get(sprite.id) ?? null}
              included={includes[sprite.id] ?? false}
              override={overrides[sprite.id]}
              globalRecipe={globalRecipe}
              selected={selectedIds.has(sprite.id)}
              onToggleInclude={toggleInclude}
              onSelect={select}
              includeLabel={includeLabel}
              badge={overrides[sprite.id] ? badgeLabel(overrides[sprite.id]) : defaultBadge}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

function isNoopRecolor(applied: { recipe: ColorRecipe; strength: number }): boolean {
  if (applied.strength <= 1e-6) {
    return true;
  }
  for (const band of ALL_BANDS) {
    const delta = applied.recipe.bands[band];
    if (
      Math.abs(delta.hueDeg) > 1e-6 ||
      Math.abs(delta.satDelta) > 1e-6 ||
      Math.abs(delta.valDelta) > 1e-6
    ) {
      return false;
    }
  }
  return true;
}

const PNG_DATA_URL_PREFIX = "data:image/png;base64,";

/** Shared by all previews: drawing and reading back happen in one step. */
let decodeContext: CanvasRenderingContext2D | null = null;

async function decodeThumbToImageData(url: string): Promise<ImageData | null> {
  if (typeof createImageBitmap === "function" && url.startsWith(PNG_DATA_URL_PREFIX)) {
    const binary = atob(url.slice(PNG_DATA_URL_PREFIX.length));
    const png = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) {
      png[index] = binary.charCodeAt(index);
    }
    const bitmap = await createImageBitmap(new Blob([png], { type: "image/png" }));
    decodeContext ??= document.createElement("canvas").getContext("2d", {
      willReadFrequently: true,
    });
    if (!decodeContext) {
      bitmap.close();
      return null;
    }
    // Setting the size also clears the canvas.
    decodeContext.canvas.width = bitmap.width;
    decodeContext.canvas.height = bitmap.height;
    decodeContext.drawImage(bitmap, 0, 0);
    const data = decodeContext.getImageData(0, 0, bitmap.width, bitmap.height);
    bitmap.close();
    return data;
  }
  return new Promise((resolve) => {
    const image = new Image();
    image.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = image.width;
      canvas.height = image.height;
      const context = canvas.getContext("2d");
      if (!context) {
        resolve(null);
        return;
      }
      context.drawImage(image, 0, 0);
      resolve(context.getImageData(0, 0, canvas.width, canvas.height));
    };
    image.onerror = () => resolve(null);
    image.src = url;
  });
}

type MenuRecolorTileProps = {
  sprite: DiscoveredSprite;
  thumbUrl: string | null;
  source: ImageData | null;
  included: boolean;
  override: SpriteOverride | undefined;
  globalRecipe: ColorRecipe;
  selected: boolean;
  onToggleInclude: (id: string, included: boolean) => void;
  onSelect: (id: string, event: { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean }) => void;
  includeLabel: string;
  badge: string;
};

const MenuRecolorTile = memo(function MenuRecolorTile({
  sprite,
  thumbUrl,
  source,
  included,
  override,
  globalRecipe,
  selected,
  onToggleInclude,
  onSelect,
  includeLabel,
  badge,
}: MenuRecolorTileProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const scratchRef = useRef<{ canvas: HTMLCanvasElement; image: ImageData } | null>(null);
  const applied = useMemo(
    () => effectiveRecolor(included, globalRecipe, override),
    [globalRecipe, included, override],
  );
  const needsRecolor = applied !== null && !isNoopRecolor(applied);

  useEffect(() => {
    if (!applied) {
      return;
    }
    const canvas = canvasRef.current;
    if (!canvas || !source) {
      return;
    }
    const context = canvas.getContext("2d");
    if (!context) {
      return;
    }
    // Setting the size clears a canvas and allocates it again, even when the size is the same.
    if (canvas.width !== PREVIEW_BOX || canvas.height !== PREVIEW_BOX) {
      canvas.width = PREVIEW_BOX;
      canvas.height = PREVIEW_BOX;
    }
    let scratch = scratchRef.current;
    if (scratch?.image.width !== source.width || scratch.image.height !== source.height) {
      scratch = {
        canvas: document.createElement("canvas"),
        image: new ImageData(source.width, source.height),
      };
      scratch.canvas.width = source.width;
      scratch.canvas.height = source.height;
      scratchRef.current = scratch;
    }
    scratch.image.data.set(source.data);
    applyColorRecipeToBytes(scratch.image.data, applied.recipe, applied.strength);
    const sourceContext = scratch.canvas.getContext("2d");
    if (!sourceContext) {
      return;
    }
    sourceContext.putImageData(scratch.image, 0, 0);
    const scale = Math.min(PREVIEW_BOX / source.width, PREVIEW_BOX / source.height);
    const width = Math.max(1, Math.round(source.width * scale));
    const height = Math.max(1, Math.round(source.height * scale));
    const x = Math.floor((PREVIEW_BOX - width) / 2);
    const y = Math.floor((PREVIEW_BOX - height) / 2);
    context.imageSmoothingEnabled = false;
    context.clearRect(0, 0, PREVIEW_BOX, PREVIEW_BOX);
    context.drawImage(scratch.canvas, x, y, width, height);
  }, [applied, source]);

  return (
    <div
      role="button"
      tabIndex={0}
      aria-label={sprite.name}
      className={`tm-menu-recolor-tile${selected ? " is-selected" : ""}`}
      onClick={(event) =>
        onSelect(sprite.id, {
          shiftKey: event.shiftKey,
          ctrlKey: event.ctrlKey,
          metaKey: event.metaKey,
        })
      }
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onSelect(sprite.id, { shiftKey: event.shiftKey, ctrlKey: event.ctrlKey, metaKey: event.metaKey });
        }
      }}
    >
      {needsRecolor ? (
        <canvas ref={canvasRef} className="tm-menu-recolor-thumb" />
      ) : thumbUrl ? (
        <img src={thumbUrl} alt="" className="tm-menu-recolor-thumb" draggable={false} />
      ) : (
        <canvas ref={canvasRef} className="tm-menu-recolor-thumb" />
      )}
      {isMobileShell() ? <span className="tm-menu-recolor-name">{sprite.name}</span> : null}
      <span className="tm-menu-recolor-badge">{badge}</span>
      <div
        className="tm-menu-recolor-include"
        onClick={(event) => event.stopPropagation()}
      >
        <ToolCheckboxField
          label={includeLabel}
          checked={included}
          onChange={(next) => onToggleInclude(sprite.id, next)}
        />
      </div>
    </div>
  );
});
