/// <reference types="node" />
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  SHOWCASE_BACKGROUNDS,
  SHOWCASE_FORMATS,
  SHOWCASE_ICON_TYPES,
  SHOWCASE_PRESETS,
  SHOWCASE_SECTIONS,
  defaultShowcaseState,
  showcaseCounts,
  showcaseFileName,
  showcaseSizeFor,
  withShowcaseSection,
  type ShowcaseSize,
  type ShowcaseSummary,
} from "./showcase";

const size = (scale: number): ShowcaseSize => ({ scale, width: 12.8 * scale, height: 7.2 * scale });

/** The names of a Rust enum's variants as serde writes them in camelCase. */
function rustVariants(name: string): string[] {
  const dir = path.resolve(__dirname, "../../src-tauri/src/core/showcase");
  const source = fs
    .readdirSync(dir)
    .map((file) => fs.readFileSync(path.join(dir, file), "utf8"))
    .join("\n");
  const body = new RegExp(`pub enum ${name} \\{([^}]*)\\}`).exec(source)?.[1] ?? "";
  return [...body.matchAll(/^\s*([A-Z]\w*),/gm)].map(
    ([, variant]) => variant[0].toLowerCase() + variant.slice(1),
  );
}

describe("the choices of a showcase", () => {
  it("are the ones the engine reads", () => {
    const sorted = (names: readonly string[]): string[] => [...names].sort();
    expect(sorted(rustVariants("Preset"))).toEqual(sorted(SHOWCASE_PRESETS));
    expect(rustVariants("Section")).toEqual([...SHOWCASE_SECTIONS]);
    expect(sorted(rustVariants("BackgroundKind"))).toEqual(sorted(SHOWCASE_BACKGROUNDS));
    expect(sorted(rustVariants("ExportFormat"))).toEqual(sorted(SHOWCASE_FORMATS));
    // The labels of the icon types go to the engine as a list, so the order counts as well.
    expect(rustVariants("IconKind")).toEqual([...SHOWCASE_ICON_TYPES]);
  });

  it("start with everything shown, and every new page gets its own copy", () => {
    const first = defaultShowcaseState();
    expect(first.options.sections).toEqual([...SHOWCASE_SECTIONS]);
    expect(first).toMatchObject({ packDir: "", options: { preset: "fullSheet", watermark: true } });
    first.options.sections.pop();
    expect(defaultShowcaseState().options.sections).toHaveLength(SHOWCASE_SECTIONS.length);
  });

  it("keep the sections in the order of the picture, however they are switched", () => {
    const without = withShowcaseSection(SHOWCASE_SECTIONS, "buttons", false);
    expect(without).toEqual(["icons", "sprites", "fonts", "backgrounds", "grounds"]);
    expect(withShowcaseSection(["fonts", "icons"], "buttons", true)).toEqual(["icons", "buttons", "fonts"]);
    expect(withShowcaseSection(["icons"], "icons", true)).toEqual(["icons"]);
    expect(withShowcaseSection(["icons"], "icons", false)).toEqual([]);
  });
});

describe("what a pack has", () => {
  it("is counted for each section", () => {
    const summary = {
      icons: [
        { kind: "cube", count: 4 },
        { kind: "ship", count: 2 },
      ],
      buttons: 3,
      sprites: 5,
      fonts: ["bigFont"],
      backgrounds: 0,
      grounds: 1,
    } as ShowcaseSummary;
    expect(showcaseCounts(summary)).toEqual({
      icons: 6,
      buttons: 3,
      sprites: 5,
      fonts: 1,
      backgrounds: 0,
      grounds: 1,
    });
  });
});

describe("the size and name of the file", () => {
  it("falls back to the plain size when a picture has grown too large for the chosen one", () => {
    const sizes = [size(100), size(150), size(200)];
    expect(showcaseSizeFor(sizes, 200)).toBe(sizes[2]);
    expect(showcaseSizeFor(sizes.slice(0, 2), 200)).toBe(sizes[0]);
    expect(showcaseSizeFor([], 100)).toBeUndefined();
  });

  it("names the pack, the size and the format", () => {
    expect(showcaseFileName("Nebula", size(100), "png")).toBe("Nebula showcase 1280x720.png");
    expect(showcaseFileName("星空", size(100), "jpg")).toBe("星空 showcase 1280x720.jpg");
  });

  it("leaves out what a file name cannot have", () => {
    expect(showcaseFileName('A/B\\C: "D" <E>|?*', size(100), "png")).toBe("A B C D E showcase 1280x720.png");
    expect(showcaseFileName("../../etc/passwd", size(100), "png")).toBe("etc passwd showcase 1280x720.png");
    expect(showcaseFileName("  ...  ", size(100), "png")).toBe("showcase 1280x720.png");
    expect(showcaseFileName("line\nbreak\u0000", size(100), "png")).toBe("line break showcase 1280x720.png");
    expect(showcaseFileName("🎮".repeat(200), size(100), "png")).toBe(
      `${"🎮".repeat(80)} showcase 1280x720.png`,
    );
  });
});
