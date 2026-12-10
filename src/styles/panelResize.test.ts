/// <reference types="node" />
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { PANEL_LIMITS, panelWidthCap } from "../components/tools/chrome/panelWidth";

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

  // Dec7-T7 / Dec7-T8: the CSS vw caps must match PANEL_LIMITS so the rendered track,
  // the stored width and the handle's ARIA range agree.
  it("mirrors every PANEL_LIMITS viewportRatio as a vw cap in the CSS", () => {
    const particleCss = readRepoFile("src/styles/tool-page-particle.css");
    const geodeCss = readRepoFile("src/styles/tool-page-geode-recolor.css");
    const vw = (ratio: number | undefined) => `${Math.round((ratio ?? 0) * 100)}vw`;

    expect(toolChromeCss).toContain(
      `min(${PANEL_LIMITS.reportRail.max}px, ${vw(PANEL_LIMITS.reportRail.viewportRatio)})`,
    );
    expect(PANEL_LIMITS.packRail.viewportRatio).toBe(PANEL_LIMITS.reportRail.viewportRatio);
    expect(particleCss).toContain(
      `min(var(--tm-pe-inspector-width, 340px), ${vw(PANEL_LIMITS.particleInspector.viewportRatio)})`,
    );
    expect(geodeCss).toContain(
      `minmax(${PANEL_LIMITS.geodePreview.min}px, min(var(--tm-geode-preview-width, 280px), ${vw(PANEL_LIMITS.geodePreview.viewportRatio)}))`,
    );
  });

  it("leaves the particle canvas and Geode middle column room at small windows", () => {
    // 1024px is the Tauri minWidth; 1361px is the first width where Geode is resizable.
    expect(panelWidthCap(PANEL_LIMITS.particleInspector, 1024)).toBe(410);
    expect(panelWidthCap(PANEL_LIMITS.geodePreview, 1361)).toBe(408);
    expect(panelWidthCap(PANEL_LIMITS.geodePreview, 1920)).toBe(PANEL_LIMITS.geodePreview.max);
  });

  it("narrows the Pack Installer rail default at <=1360px", () => {
    const media = toolChromeCss.indexOf("@media (max-width: 1360px)");
    expect(media).toBeGreaterThanOrEqual(0);
    const block = toolChromeCss.slice(media, toolChromeCss.indexOf("\n}\n", media));
    expect(block).toMatch(
      /\.tm-shell--path \.tm-view-tool\[data-page="texturePackInstaller"\]\s*\{\s*--tm-tool-rail-width:\s*360px;/,
    );
  });
});
