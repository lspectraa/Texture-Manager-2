import { describe, expect, it } from "vitest";
import {
  ALL_SPRITES_FILTER,
  filterPackSprites,
  LOOSE_IMAGES_FILTER,
  MAX_LISTED_SHEETS_PER_FOLDER,
  packSheetFilters,
  packSpriteFileName,
  packSpriteTiles,
  type PackSprites,
  type PackSpriteSheet,
} from "./packSprites";

function sheet(path: string, spriteNames: string[]): PackSpriteSheet {
  const slash = path.lastIndexOf("/");
  return {
    path,
    image: path.replace(/\.plist$/, ".png"),
    name: path.slice(slash + 1).replace(/\.plist$/, ""),
    folder: slash < 0 ? "" : path.slice(0, slash),
    spriteNames,
  };
}

const PACK: PackSprites = {
  sheets: [
    sheet("GJ_GameSheet03-uhd.plist", ["edit_eBtn_001.png", "GJ_playBtn_001.png"]),
    sheet("icons/player_01-uhd.plist", ["player_01_001.png"]),
    sheet("icons/player_02-uhd.plist", ["player_02_001.png", "player_02_glow_001.png"]),
  ],
  images: ["GJ_gradientBG-uhd.png", "extras/play_banner.png"],
  unreadable: [],
};

describe("packSpriteTiles", () => {
  it("lists every frame and loose image with a unique id and what the backend needs", () => {
    const tiles = packSpriteTiles(PACK);
    expect(tiles).toHaveLength(7);
    expect(new Set(tiles.map((tile) => tile.id)).size).toBe(7);
    expect(tiles[2]).toMatchObject({
      sheet: "icons/player_01-uhd.plist",
      name: "player_01_001.png",
      label: "player_01_001.png",
      source: "icons/player_01-uhd",
    });
    expect(tiles[6]).toMatchObject({
      sheet: null,
      name: "extras/play_banner.png",
      label: "play_banner.png",
      source: "extras/play_banner.png",
    });
  });
});

describe("filterPackSprites", () => {
  const tiles = packSpriteTiles(PACK);
  const names = (search: string, filter: string) =>
    filterPackSprites(tiles, search, filter).map((tile) => tile.label);

  it("finds sprites by name in all sheets, ignoring case and outer spaces", () => {
    expect(names("  PLAY", ALL_SPRITES_FILTER)).toEqual([
      "GJ_playBtn_001.png",
      "player_01_001.png",
      "player_02_001.png",
      "player_02_glow_001.png",
      "play_banner.png",
    ]);
  });

  it("does not match on the folder of a loose image", () => {
    expect(names("extras", ALL_SPRITES_FILTER)).toEqual([]);
  });

  it("limits the sprites to one sheet, one folder or the loose images", () => {
    expect(names("", "sheet:icons/player_01-uhd.plist")).toEqual(["player_01_001.png"]);
    expect(names("glow", "folder:icons")).toEqual(["player_02_glow_001.png"]);
    expect(names("", LOOSE_IMAGES_FILTER)).toEqual(["GJ_gradientBG-uhd.png", "play_banner.png"]);
  });
});

describe("packSheetFilters", () => {
  it("offers each sheet, and a folder with several sheets as a whole", () => {
    expect(packSheetFilters(PACK.sheets).map((entry) => [entry.value, entry.spriteCount])).toEqual([
      ["sheet:GJ_GameSheet03-uhd.plist", 2],
      ["folder:icons", 3],
      ["sheet:icons/player_01-uhd.plist", 1],
      ["sheet:icons/player_02-uhd.plist", 2],
    ]);
  });

  it("offers a folder with very many sheets only as a whole", () => {
    const icons = Array.from({ length: MAX_LISTED_SHEETS_PER_FOLDER + 1 }, (_, index) =>
      sheet(`icons/player_${index}.plist`, [`player_${index}.png`]),
    );
    expect(packSheetFilters(icons).map((entry) => entry.value)).toEqual(["folder:icons"]);
  });
});

describe("packSpriteFileName", () => {
  it("adds the quality of the sheet, so the same frame of two sheets gets two names", () => {
    const name = "GJ_playBtn_001.png";
    expect(packSpriteFileName({ sheet: "GJ_GameSheet03.plist", name })).toBe("GJ_playBtn_001.png");
    expect(packSpriteFileName({ sheet: "GJ_GameSheet03-hd.plist", name })).toBe(
      "GJ_playBtn_001-hd.png",
    );
    expect(packSpriteFileName({ sheet: "icons/player_01-uhd.plist", name })).toBe(
      "GJ_playBtn_001-uhd.png",
    );
    expect(packSpriteFileName({ sheet: "a-uhd.plist", name: "logo-uhd.png" })).toBe("logo-uhd.png");
  });

  it("keeps the name of an image without a sheet, without its folder", () => {
    expect(packSpriteFileName({ sheet: null, name: "extras/play_banner.png" })).toBe(
      "play_banner.png",
    );
    expect(packSpriteFileName({ sheet: null, name: "GJ_gradientBG-uhd.png" })).toBe(
      "GJ_gradientBG-uhd.png",
    );
  });

  it("makes a usable file name of any frame name", () => {
    const sheet = "mod.plist";
    expect(packSpriteFileName({ sheet, name: "geode.loader/close.png" })).toBe("close.png");
    expect(packSpriteFileName({ sheet, name: "folder\\a:b?.PNG" })).toBe("a_b_.png");
    expect(packSpriteFileName({ sheet, name: "no_extension" })).toBe("no_extension.png");
    expect(packSpriteFileName({ sheet, name: ".png" })).toBe("sprite.png");
  });
});
