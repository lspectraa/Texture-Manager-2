/** Sprite browser of the pack library: what a pack contains, and which of it is shown. */

import { graphicsTierFromPlistPath } from "../utils/iconEditorGraphicsTier";

export type PackSpriteSheet = {
  /** Plist path below the pack folder. Identifies the sheet. */
  path: string;
  /** The image of the sheet, relative to the pack folder. */
  image: string;
  name: string;
  /** Folder below the pack folder. Empty for the pack folder itself. */
  folder: string;
  spriteNames: string[];
};

export type PackSprites = {
  sheets: PackSpriteSheet[];
  /** PNG files that belong to no sheet, relative to the pack folder. */
  images: string[];
  /** Plists that could not be read. */
  unreadable: string[];
};

/** Names a sprite for the backend: a frame of `sheet`, or without a sheet a path in `images`. */
export type PackSpriteRef = {
  sheet: string | null;
  name: string;
};

export type PackSpriteTile = PackSpriteRef & {
  id: string;
  label: string;
  /** Sheet or file the sprite comes from. */
  source: string;
  /** The PNG that holds the sprite, relative to the pack folder: a sheet's image or the file. */
  file: string;
  folder: string;
};

export const ALL_SPRITES_FILTER = "";
export const LOOSE_IMAGES_FILTER = "images";
const FOLDER_FILTER_PREFIX = "folder:";
const SHEET_FILTER_PREFIX = "sheet:";

/**
 * Icon folders can hold thousands of small sheets, too many for a menu. Above this number a
 * folder is offered as one entry; its sprites are still found by name.
 */
export const MAX_LISTED_SHEETS_PER_FOLDER = 60;

export type PackSheetFilter = {
  value: string;
  kind: "folder" | "sheet";
  label: string;
  folder: string;
  spriteCount: number;
};

function baseName(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

function folderOf(path: string): string {
  const slash = path.lastIndexOf("/");
  return slash < 0 ? "" : path.slice(0, slash);
}

/** Every sprite of the pack: sheets first, in listing order, then the loose images. */
export function packSpriteTiles({ sheets, images }: PackSprites): PackSpriteTile[] {
  const tiles: PackSpriteTile[] = [];
  for (const sheet of sheets) {
    for (const name of sheet.spriteNames) {
      tiles.push({
        id: `${SHEET_FILTER_PREFIX}${sheet.path}#${name}`,
        sheet: sheet.path,
        name,
        label: name,
        source: sheet.folder ? `${sheet.folder}/${sheet.name}` : sheet.name,
        file: sheet.image,
        folder: sheet.folder,
      });
    }
  }
  for (const path of images) {
    tiles.push({
      id: `${LOOSE_IMAGES_FILTER}:${path}`,
      sheet: null,
      name: path,
      label: baseName(path),
      source: path,
      file: path,
      folder: folderOf(path),
    });
  }
  return tiles;
}

/**
 * Default file name for saving a sprite. Frames have the same name in the sheets of every
 * quality, so a frame gets the `-hd` or `-uhd` of its sheet, as the game names single images.
 */
export function packSpriteFileName({ sheet, name }: PackSpriteRef): string {
  const stem =
    baseName(name.replace(/\\/g, "/"))
      .replace(/\.png$/i, "")
      // Not allowed in a Windows file name.
      .replace(/[<>:"|?*\u0000-\u001f]/g, "_") || "sprite";
  const tier = sheet === null ? "low" : graphicsTierFromPlistPath(sheet);
  const suffix = tier === "low" || /-u?hd$/i.test(stem) ? "" : `-${tier}`;
  return `${stem}${suffix}.png`;
}

/** Sheet choices: sheets of the pack folder, then each subfolder as a whole and its sheets. */
export function packSheetFilters(sheets: PackSpriteSheet[]): PackSheetFilter[] {
  const byFolder = new Map<string, PackSpriteSheet[]>();
  for (const sheet of sheets) {
    const list = byFolder.get(sheet.folder);
    if (list) {
      list.push(sheet);
    } else {
      byFolder.set(sheet.folder, [sheet]);
    }
  }
  const filters: PackSheetFilter[] = [];
  for (const [folder, list] of byFolder) {
    if (folder && list.length > 1) {
      filters.push({
        value: `${FOLDER_FILTER_PREFIX}${folder}`,
        kind: "folder",
        label: folder,
        folder,
        spriteCount: list.reduce((sum, sheet) => sum + sheet.spriteNames.length, 0),
      });
    }
    if (folder && list.length > MAX_LISTED_SHEETS_PER_FOLDER) {
      continue;
    }
    for (const sheet of list) {
      filters.push({
        value: `${SHEET_FILTER_PREFIX}${sheet.path}`,
        kind: "sheet",
        label: sheet.name,
        folder,
        spriteCount: sheet.spriteNames.length,
      });
    }
  }
  return filters;
}

function matchesFilter(tile: PackSpriteTile, filter: string): boolean {
  if (filter === ALL_SPRITES_FILTER) {
    return true;
  }
  if (filter === LOOSE_IMAGES_FILTER) {
    return tile.sheet === null;
  }
  if (tile.sheet === null) {
    return false;
  }
  if (filter.startsWith(FOLDER_FILTER_PREFIX)) {
    return tile.folder === filter.slice(FOLDER_FILTER_PREFIX.length);
  }
  return tile.sheet === filter.slice(SHEET_FILTER_PREFIX.length);
}

export function filterPackSprites(
  tiles: PackSpriteTile[],
  search: string,
  filter: string,
): PackSpriteTile[] {
  const query = search.trim().toLowerCase();
  return tiles.filter(
    (tile) =>
      matchesFilter(tile, filter) && (!query || tile.label.toLowerCase().includes(query)),
  );
}
