/// <reference types="node" />
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { pathSectionKey } from "../config/pathHome";
import { TOOL_NAV_SECTIONS, isUpcomingTool } from "../config/toolNavigation";

const shell = fs.readFileSync(path.resolve(__dirname, "path-shell.css"), "utf8");

/** Every column list the stylesheet gives the tool cards of a home card, in any media query. */
function columnsOf(slot: string): string[] {
  const rule = new RegExp(`\\.tm-chamber-wrap\\.${slot} \\.tm-tcards \\{([^}]*)\\}`, "g");
  return [...shell.matchAll(rule)].flatMap(
    (match) => /grid-template-columns:\s*([^;]+);/.exec(match[1])?.[1] ?? [],
  );
}

describe("the Pack tools card of the home screen", () => {
  it("shows its tools in three columns and two rows", () => {
    expect(columnsOf("packs")).toEqual(["repeat(3, minmax(0, 1fr))"]);
    const packs = TOOL_NAV_SECTIONS.find((section) => pathSectionKey(section) === "packs");
    expect(packs?.tools.map((tool) => tool.id)).toEqual([
      "randomizer",
      "massFx",
      "audio",
      "convertToNewVersion",
      "showcase",
      "texturePackInstaller",
    ]);
    // The card has room for two rows. A third one would be cut off.
    expect(packs?.tools.length).toBeLessThanOrEqual(6);
    expect(packs?.tools.some((tool) => isUpcomingTool(tool.id))).toBe(false);
  });
});
