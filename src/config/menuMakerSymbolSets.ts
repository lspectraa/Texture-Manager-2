import sources from "../../src-tauri/resources/menu-maker/icons/sources.json";

/** A set of symbols that comes with Menu Maker, as the About page names it. */
export type BundledSymbolSet = {
  id: string;
  name: string;
  /** SPDX id of the set's license. */
  license: string;
  author: string;
  homepage: string;
  /** The license asks for credit (CC BY). Menu Maker credits every set anyway. */
  attributionRequired: boolean;
};

/**
 * The symbol sets Menu Maker ships, read from the same file the engine and the vendoring script
 * read (`src-tauri/resources/menu-maker/icons/sources.json`), so the About page cannot name a set
 * or a license the app does not ship.
 */
export const BUNDLED_SYMBOL_SETS: readonly BundledSymbolSet[] = sources.sets.map((set) => ({
  id: set.id,
  name: set.name,
  license: set.spdx,
  author: set.author,
  homepage: set.homepage,
  attributionRequired: set.attributionRequired,
}));
