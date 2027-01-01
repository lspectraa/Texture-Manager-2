import { useEffect, useState, useSyncExternalStore, type CSSProperties } from "react";
import type { MenuMakerSymbolManifest } from "../../../domain/menuMaker";
import { getMenuMakerAssetPreview, getMenuMakerSymbolSvgs } from "../../../services/tauriMenuMaker";

/** Symbols one call gives the SVG text of at most (the engine's limit). */
const MAX_SYMBOL_SVGS = 600;

// The pictures the engine gave so far. A symbol never changes; a library picture keeps its id.
const symbolSvgs = new Map<string, string>();
const symbolsAsked = new Set<string>();
// Every place that shows symbols hears of the ones that were read, whoever asked for them.
let symbolsRead = 0;
const symbolListeners = new Set<() => void>();
const listenToSymbols = (listener: () => void): (() => void) => {
  symbolListeners.add(listener);
  return () => {
    symbolListeners.delete(listener);
  };
};
const symbolsReadSoFar = (): number => symbolsRead;
const assetPreviews = new Map<string, Promise<string | null>>();

/** Forgets the small pictures of the library, after it changed. */
export function forgetAssetPreviews(): void {
  assetPreviews.clear();
}

/** Forgets every picture that was read. For tests, which start each with an engine of their own. */
export function forgetMenuMakerThumbs(): void {
  symbolSvgs.clear();
  symbolsAsked.clear();
  assetPreviews.clear();
}

/**
 * The SVG of a bundled symbol as the app shows it. A set that draws every symbol on a filled
 * square (game-icons.net) loses that square, as it does when the engine draws the symbol.
 */
export function symbolSvgForDisplay(svg: string, background: "none" | "firstPath"): string {
  if (background !== "firstPath") {
    return svg;
  }
  return svg.replace(/<path\b[^>]*\/>|<path\b[^>]*>.*?<\/path>/s, "");
}

export const svgDataUrl = (svg: string): string => `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;

/** The SVG text of the bundled symbols in `ids`, as far as it has been read. Asks for the rest. */
export function useSymbolSvgs(ids: readonly string[]): ReadonlyMap<string, string> {
  useSyncExternalStore(listenToSymbols, symbolsReadSoFar);
  const key = ids.join("|");
  useEffect(() => {
    const missing = ids.filter((id) => !symbolsAsked.has(id));
    if (missing.length === 0) {
      return;
    }
    for (const id of missing) {
      symbolsAsked.add(id);
    }
    // Not given up when this place goes: another one may be waiting for the same symbols.
    void (async () => {
      for (let at = 0; at < missing.length; at += MAX_SYMBOL_SVGS) {
        const part = missing.slice(at, at + MAX_SYMBOL_SVGS);
        const answer = await getMenuMakerSymbolSvgs(part);
        if (!answer.ok) {
          for (const id of part) {
            symbolsAsked.delete(id);
          }
          continue;
        }
        for (const symbol of answer.value) {
          symbolSvgs.set(symbol.id, symbol.svg);
        }
        symbolsRead += 1;
        for (const listener of [...symbolListeners]) {
          listener();
        }
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return symbolSvgs;
}

type SymbolGlyphProps = {
  /** `set:name`. */
  id: string;
  symbols: MenuMakerSymbolManifest;
  svgs: ReadonlyMap<string, string>;
  className?: string;
};

/** A bundled symbol in the color of the text around it. Empty until its picture is read. */
export function SymbolGlyph({ id, symbols, svgs, className = "" }: SymbolGlyphProps) {
  const svg = svgs.get(id);
  const set = id.slice(0, Math.max(0, id.indexOf(":")));
  const background = symbols.sets.find((entry) => entry.id === set)?.background ?? "none";
  const style = svg
    ? ({ "--mm-glyph": `url("${svgDataUrl(symbolSvgForDisplay(svg, background))}")` } as CSSProperties)
    : undefined;
  return (
    <span
      className={`tm-mm-glyph${svg ? "" : " is-empty"}${className ? ` ${className}` : ""}`}
      style={style}
      aria-hidden="true"
    />
  );
}

/** One bundled symbol, read on its own: for a row that shows the symbol a scope has. */
export function BundledSymbol({ id, symbols, className }: Omit<SymbolGlyphProps, "svgs">) {
  const svgs = useSymbolSvgs([id]);
  return <SymbolGlyph id={id} symbols={symbols} svgs={svgs} className={className} />;
}

/** A small picture of a library file, as a PNG data URL. `null` until it is read, or if it is gone. */
export function useAssetPreview(id: string | null, maxSide = 128): string | null {
  const [state, setState] = useState<{ id: string | null; url: string | null }>({ id: null, url: null });
  useEffect(() => {
    if (!id) {
      return;
    }
    let gone = false;
    const key = `${id}@${maxSide}`;
    let asked = assetPreviews.get(key);
    if (!asked) {
      asked = getMenuMakerAssetPreview(id, maxSide).then((answer) => (answer.ok ? answer.value : null));
      assetPreviews.set(key, asked);
    }
    void asked.then((url) => {
      if (!gone) {
        setState({ id, url });
      }
    });
    return () => {
      gone = true;
    };
  }, [id, maxSide]);
  return state.id === id ? state.url : null;
}

type AssetThumbProps = { id: string | null; maxSide?: number; className?: string };

/** A library picture, small. */
export function AssetThumb({ id, maxSide, className = "" }: AssetThumbProps) {
  const url = useAssetPreview(id, maxSide);
  return (
    <span className={`tm-mm-thumb${className ? ` ${className}` : ""}`} aria-hidden="true">
      {url ? <img src={url} alt="" draggable={false} /> : null}
    </span>
  );
}
