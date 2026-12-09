/// <reference types="node" />
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(__dirname, "../..");

function readRepoFile(relativePath: string): string {
  return fs.readFileSync(path.join(repoRoot, relativePath), "utf8");
}

/** Body of the first rule whose selector list is exactly `selector`. */
function declarationBlock(css: string, selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(`(^|\\})\\s*${escaped}\\s*\\{`, "m");
  const match = pattern.exec(css);
  if (!match) {
    return "";
  }
  const open = match.index + match[0].length - 1;
  const close = css.indexOf("}", open);
  return css.slice(open + 1, close);
}

function pxValue(block: string, property: string): number {
  const match = new RegExp(`(?:^|;|\\s)${property}:\\s*(-?\\d+(?:\\.\\d+)?)(?:px)?\\s*;`).exec(block);
  return match ? Number(match[1]) : Number.NaN;
}

describe("panel resize handle CSS", () => {
  const toolChromeCss = readRepoFile("src/styles/tool-chrome.css");
  const toolComponentsCss = readRepoFile("src/styles/tool-components.css");

  // Dec7-T1: three of the four panels clip overflow, so the handle must not hang outside.
  it("keeps the handle, its line and its focus ring inside the panel border box", () => {
    const handle = declarationBlock(toolChromeCss, ".tm-panel-resize");
    expect(handle).toMatch(/position:\s*absolute/);
    expect(pxValue(handle, "left")).toBeGreaterThanOrEqual(0);

    const line = declarationBlock(toolChromeCss, ".tm-panel-resize::before");
    expect(pxValue(line, "left")).toBeGreaterThanOrEqual(0);

    const focus = declarationBlock(toolChromeCss, ".tm-panel-resize:focus-visible");
    expect(focus).toMatch(/outline:\s*2px solid/);
    expect(pxValue(focus, "outline-offset")).toBeLessThanOrEqual(0);
  });

  it("does not let the section child rule turn the Geode handle into an in-flow box", () => {
    const sectionChildRule = /\[data-shell\] \.tm-sec > \*([^{]*)\{[^}]*position:\s*relative/.exec(
      toolComponentsCss,
    );
    expect(sectionChildRule).not.toBeNull();
    expect(sectionChildRule?.[1]).toContain(":not(.tm-panel-resize)");
  });

  // Dec7-T2: at <=1360px the Geode preview spans the row and ignores its width variable.
  it("hides the Geode handle where the preview width has no effect", () => {
    const geodeCss = readRepoFile("src/styles/tool-page-geode-recolor.css");
    const media = geodeCss.indexOf("@media (max-width: 1360px)");
    expect(media).toBeGreaterThanOrEqual(0);
    const block = geodeCss.slice(media, geodeCss.indexOf("\n}\n", media));
    expect(block).toMatch(/\.tm-geode-ws \.tm-panel-resize\s*\{\s*display:\s*none;/);
  });

  // Dec7-T3: the plist overlay's 320ms width transition must not run during a drag.
  it("turns off the icon plist width transition while a panel is being resized", () => {
    const iconCss = readRepoFile("src/styles/tool-page-icon-editor.css");
    expect(iconCss).toMatch(
      /html\.tm-panel-resizing[^{]*\.tm-icon-editor-plist-overlay\s*\{\s*transition:\s*none;/,
    );
  });
});
