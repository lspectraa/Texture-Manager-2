import { describe, expect, it } from "vitest";
import { MOBILE_TOOL_COUNT, TOOL_NAV_SECTIONS, isToolListedOnMobile } from "../../config/toolNavigation";
import { formatHsvSummary } from "../tools/hsvSlider";
import { ioSummaryHint } from "../tools/layout/ToolPathsSection";
import { splitHomeTitle } from "./MobileHome";

describe("splitHomeTitle (mobile home heading wave under the last line)", () => {
  it("puts the last two words on the waved line", () => {
    expect(splitHomeTitle("What would you like to work on?")).toEqual({
      lead: "What would you like to",
      last: "work on?",
    });
  });

  it("keeps short titles on one waved line", () => {
    expect(splitHomeTitle("Hello there")).toEqual({ lead: "", last: "Hello there" });
    expect(splitHomeTitle("  Hi  ")).toEqual({ lead: "", last: "Hi" });
  });
});

describe("ioSummaryHint (collapsed I/O summary)", () => {
  it("shows input → output basenames", () => {
    expect(ioSummaryHint("/storage/emulated/0/packs/MyPack", "/storage/emulated/0/packs/MyPack-split")).toBe(
      "MyPack → MyPack-split",
    );
  });

  it("fills a missing side with an ellipsis", () => {
    expect(ioSummaryHint("C:\\packs\\MyPack", "")).toBe("MyPack → …");
    expect(ioSummaryHint("  ", "/out/dir")).toBe("… → dir");
  });

  it("returns undefined when both are empty", () => {
    expect(ioSummaryHint("", " ")).toBeUndefined();
  });
});

describe("formatHsvSummary (Color sheet button meta)", () => {
  it("formats the identity like the slider readouts (zero carries no sign)", () => {
    expect(formatHsvSummary({ hueDeg: 0, satDelta: 0, valDelta: 0 })).toBe("0° · 0% · 0%");
  });

  it("formats the acceptance delta (hue 80 / sat +40 / val +20)", () => {
    expect(formatHsvSummary({ hueDeg: 80, satDelta: 0.4, valDelta: 0.2 })).toBe("+80° · +40% · +20%");
  });

  it("keeps the sign on negative deltas", () => {
    expect(formatHsvSummary({ hueDeg: -30, satDelta: -0.25, valDelta: 0 })).toBe("-30° · -25% · 0%");
  });
});

describe("mobile tool listing", () => {
  it("hides Upscaler and Converter on Android", () => {
    expect(isToolListedOnMobile("upscaler")).toBe(false);
    expect(isToolListedOnMobile("convertToNewVersion")).toBe(false);
    expect(isToolListedOnMobile("splitter")).toBe(true);
    expect(isToolListedOnMobile("geodeButtons")).toBe(true);
  });

  it("counts only the listed tools for the mobile home", () => {
    const listed = TOOL_NAV_SECTIONS.flatMap((section) => section.tools).filter(
      (tool) => !tool.upcoming && isToolListedOnMobile(tool.id),
    );
    expect(MOBILE_TOOL_COUNT).toBe(listed.length);
    expect(listed.some((tool) => tool.id === "upscaler" || tool.id === "convertToNewVersion")).toBe(false);
  });
});
