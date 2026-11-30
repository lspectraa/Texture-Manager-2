import { describe, expect, it } from "vitest";
import { toolChromeMeta } from "./toolChromeMeta";
import { TOOL_EMBLEM_MARKUP } from "./toolArt";
import { TOOL_NAV_SECTIONS } from "../../../config/toolNavigation";

describe("toolChromeMeta (PC crescent header)", () => {
  it("uses the section number, title and neon accent of each tool", () => {
    expect(toolChromeMeta("iconEditor")).toMatchObject({
      accent: "cyan",
      number: "01",
      kickerKey: "sections.design.title",
      titleKey: "tools.iconEditor.label",
      descriptionKey: "tools.iconEditor.description",
    });
    expect(toolChromeMeta("splitter")).toMatchObject({ accent: "sky", number: "02", kickerKey: "sections.sheets.title" });
    expect(toolChromeMeta("convertToNewVersion")).toMatchObject({
      accent: "amber",
      number: "03",
      titleKey: "tools.convertToNewVersion.label",
    });
  });

  it("puts Settings, About and Welcome under 00 App in sky", () => {
    for (const page of ["settings", "about", "onboarding"] as const) {
      expect(toolChromeMeta(page)).toMatchObject({ accent: "sky", number: "00", kickerKey: "appPages.kicker" });
    }
  });

  it("has an emblem watermark for every tool and app page", () => {
    const ids = TOOL_NAV_SECTIONS.flatMap((section) => section.tools.map((tool) => tool.id));
    for (const id of [...ids, "settings", "about", "onboarding"] as const) {
      expect(TOOL_EMBLEM_MARKUP[id]).toMatch(/^<svg/);
    }
  });
});
