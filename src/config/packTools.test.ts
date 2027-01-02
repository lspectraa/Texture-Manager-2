import { describe, expect, it } from "vitest";
import { PACK_BACKUP_TOOLS } from "../domain/settings";
import { PACK_TOOLS, packToolOfBackup, packToolsFor } from "./packTools";
import { isToolUnavailableOnMobile, TOOL_NAV_SECTIONS } from "./toolNavigation";

describe("tools that the library can send a pack to", () => {
  it("are the ones that read a pack folder, in the order of the navigation", () => {
    const inNavigation = TOOL_NAV_SECTIONS.flatMap(({ tools }) => tools.map(({ id }) => id));
    // Font Maker (tm2-028) makes a font from its own settings and reads no pack.
    const notPackTools: string[] = [
      "iconEditor",
      "particleEditor",
      "menuMaker",
      "fontMaker",
      "texturePackInstaller",
    ];
    expect(PACK_TOOLS.map(({ id }) => id)).toEqual(
      inNavigation.filter((id) => !notPackTools.includes(id)),
    );
  });

  it("leave out what a phone does not have", () => {
    const onPhone = packToolsFor(true).map(({ id }) => id);
    expect(packToolsFor(false)).toBe(PACK_TOOLS);
    expect(onPhone).not.toContain("upscaler");
    expect(onPhone).not.toContain("convertToNewVersion");
    expect(onPhone).not.toContain("showcase");
    expect(onPhone).toHaveLength(PACK_TOOLS.length - 3);
    expect(onPhone.some(isToolUnavailableOnMobile)).toBe(false);
  });

  it("have every backup choice of the settings, and none where no pack is changed", () => {
    for (const backup of PACK_BACKUP_TOOLS) {
      expect(PACK_TOOLS.filter((tool) => tool.backup === backup)).toEqual([
        { id: packToolOfBackup(backup), backup },
      ]);
    }
    expect(PACK_TOOLS.filter(({ backup }) => backup === null).map(({ id }) => id)).toEqual([
      "splitter",
      "showcase",
    ]);
  });
});
