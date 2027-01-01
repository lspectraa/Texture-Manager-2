/**
 * What the real app has built in, read from the same files the engine reads
 * (`src-tauri/resources/menu-maker/`): the button catalog, the preset symbols, the five symbol
 * sets with every symbol's SVG and each set's license. Development only.
 */
import catalogText from "../../../src-tauri/resources/menu-maker/catalog.json?raw";
import manifestText from "../../../src-tauri/resources/menu-maker/icons/manifest.json?raw";
import presetText from "../../../src-tauri/resources/menu-maker/preset-symbols.json?raw";
import type {
  MenuMakerCatalog,
  MenuMakerCatalogSprite,
  MenuMakerGeodeKind,
  MenuMakerKind,
  MenuMakerMeaning,
  MenuMakerPresetData,
  MenuMakerPresetSymbol,
  MenuMakerSymbolManifest,
  MenuMakerSymbolRecord,
  MenuMakerSymbolSet,
} from "../../domain/menuMaker";

export const catalog = JSON.parse(catalogText) as MenuMakerCatalog;
export const presetData = JSON.parse(presetText) as MenuMakerPresetData;

// The file calls the symbols "icons", as the sets do. The engine gives them to the app as "symbols".
type ManifestFile = {
  schema: number;
  sets: (Omit<MenuMakerSymbolSet, "symbols"> & { icons: number })[];
  icons: MenuMakerSymbolRecord[];
};
const manifestFile = JSON.parse(manifestText) as ManifestFile;
export const symbolManifest: MenuMakerSymbolManifest = {
  schema: manifestFile.schema,
  sets: manifestFile.sets.map(({ icons, ...set }) => ({ ...set, symbols: icons })),
  symbols: manifestFile.icons,
};

export const spriteByName = new Map<string, MenuMakerCatalogSprite>(
  catalog.sprites.map((sprite) => [sprite.name, sprite]),
);
export const kindById = new Map<string, MenuMakerKind>(catalog.kinds.map((kind) => [kind.id, kind]));
export const symbolById = new Map<string, MenuMakerSymbolRecord>(
  symbolManifest.symbols.map((symbol) => [symbol.id, symbol]),
);
const meaningById = new Map<string, MenuMakerMeaning>(presetData.meanings.map((meaning) => [meaning.id, meaning]));

/** The kinds of Geode's blank bases, as `geode.rs` lists them. */
export const GEODE_KINDS: (MenuMakerGeodeKind & { prefix: string | null })[] = [
  { id: "geode.circle", name: "Geode circle", shape: "circle", defaultMode: "baseOnly", prefix: "baseCircle_" },
  { id: "geode.tab", name: "Geode tab", shape: "tab", defaultMode: "baseOnly", prefix: "baseTab_Normal_" },
  { id: "geode.editor", name: "Geode editor button", shape: "roundedSquare", defaultMode: "baseOnly", prefix: "baseEditor_Normal_" },
  { id: "geode.account", name: "Geode account button", shape: "roundedSquare", defaultMode: "baseOnly", prefix: "baseAccount_Normal_" },
  { id: "geode.iconSelect", name: "Geode icon select button", shape: "roundedSquare", defaultMode: "baseOnly", prefix: "baseIconSelect_" },
  { id: "geode.leaderboard", name: "Geode leaderboard button", shape: "roundedSquare", defaultMode: "baseOnly", prefix: "baseLeaderboard_" },
  { id: "geode.cross", name: "Geode cross", shape: "cross", defaultMode: "baseOnly", prefix: "baseCross_" },
  { id: "geode.category", name: "Geode category card", shape: "card", defaultMode: "baseOnly", prefix: "baseCategory_" },
  { id: "geode.other", name: "Other mod sprite", shape: "none", defaultMode: "keepOriginal", prefix: null },
];

/** The preset symbol of a catalog sprite in `symbolSet`, as `symbols.rs` works it out. */
export function presetSymbolOf(sprite: MenuMakerCatalogSprite, symbolSet: string | null): MenuMakerPresetSymbol | null {
  const kind = kindById.get(sprite.kind);
  const found: [string, MenuMakerPresetSymbol["level"]] | null =
    presetData.sprites[sprite.name] !== undefined
      ? [presetData.sprites[sprite.name], "sprite"]
      : presetData.kinds[sprite.kind] !== undefined
        ? [presetData.kinds[sprite.kind], "kind"]
        : kind && presetData.families[kind.family] !== undefined
          ? [presetData.families[kind.family], "family"]
          : null;
  const meaning = found ? meaningById.get(found[0]) : undefined;
  if (!found || !meaning) {
    return null;
  }
  const asked = symbolSet !== null && meaning.symbols[symbolSet] !== undefined ? symbolSet : null;
  const set = asked ?? meaning.preset;
  const name = meaning.symbols[set];
  if (name === undefined) {
    return null;
  }
  return {
    sprite: sprite.name,
    meaning: meaning.id,
    meaningName: meaning.name,
    level: found[1],
    symbol: `${set}:${name}`,
    set,
    setFallback: symbolSet !== null && asked === null,
    match: meaning.match,
    trademark: meaning.trademark === true,
  };
}

/** Whether a bundled symbol is the symbol of a meaning that is a company's logo. */
export function isTrademarkSymbol(record: MenuMakerSymbolRecord): boolean {
  return record.meanings.some((id) => meaningById.get(id)?.trademark === true);
}

const svgFiles = import.meta.glob<string>("../../../src-tauri/resources/menu-maker/icons/**/*.svg", {
  query: "?raw",
  import: "default",
});
const licenseFiles = import.meta.glob<string>(
  [
    "../../../src-tauri/resources/menu-maker/icons/*/LICENSE",
    "../../../src-tauri/resources/menu-maker/icons/*/LICENSE.txt",
    "../../../src-tauri/resources/menu-maker/icons/*/license.txt",
  ],
  { query: "?raw", import: "default" },
);
const ICONS_DIR = "../../../src-tauri/resources/menu-maker/icons/";

const svgRead = new Map<string, Promise<string | null>>();

/** The SVG text of a bundled symbol. `null` for an id the app does not have. */
export function symbolSvg(id: string): Promise<string | null> {
  let asked = svgRead.get(id);
  if (!asked) {
    const record = symbolById.get(id);
    const load = record ? svgFiles[`${ICONS_DIR}${record.file}`] : undefined;
    asked = load ? load().catch(() => null) : Promise.resolve(null);
    svgRead.set(id, asked);
  }
  return asked;
}

export async function symbolLicense(setId: string): Promise<string> {
  const set = symbolManifest.sets.find((entry) => entry.id === setId);
  const load = set ? licenseFiles[`${ICONS_DIR}${set.licenseFile}`] : undefined;
  if (!load) {
    throw new Error("there is no such symbol set");
  }
  return load();
}
