/// <reference types="node" />
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(__dirname, "../..");

function readRepoFile(relativePath: string): string {
  return fs.readFileSync(path.join(repoRoot, relativePath), "utf8");
}

function declarationBlock(css: string, selector: string): string {
  const pattern = new RegExp(`${selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*\\{`);
  const match = pattern.exec(css);
  if (!match) {
    return "";
  }
  const open = match.index + match[0].length - 1;
  const close = css.indexOf("}", open);
  return css.slice(open + 1, close);
}

describe("mobile audit CSS and history docs", () => {
  const appCss = readRepoFile("src/App.css");
  const mobileShellCss = readRepoFile("src/styles/mobile-shell.css");

  it("clears the mobile particle stage max-height so the 52vh cap does not return", () => {
    const stage = declarationBlock(
      mobileShellCss,
      '[data-shell="mobile"] .tm-particle-editor .tm-pe-stage',
    );
    expect(stage).toMatch(/max-height:\s*none/);
    expect(appCss).toMatch(/@media \(max-width:\s*980px\)/);
    expect(appCss).toMatch(/\.tm-pe-stage\s*\{[^}]*max-height:\s*52vh/);
  });

  it("drops the dead particle --mobile and inspector-toggle rules", () => {
    expect(appCss).not.toContain(".tm-particle-editor--mobile");
    expect(appCss).not.toContain(".tm-pe-inspector-toggle");
    expect(appCss).not.toContain(".tm-pe-inspector--drawer");
    expect(appCss).not.toContain(".tm-pe-inspector-drawer-");
    expect(appCss).not.toContain(".tm-mobile-edge-tab");
    expect(appCss).not.toContain(".tm-mobile-dock");
    expect(appCss).not.toContain(".tm-sidebar");
    expect(appCss).not.toContain(".tm-mobile-nav-backdrop");
    expect(appCss).not.toContain(".tm-mobile-drawer-backdrop");
    expect(appCss).not.toMatch(/\.tm-home\b/);
    expect(mobileShellCss).toContain(".tm-m-home");
  });

  it("stacks the rename-conflict dialog above the export sheet", () => {
    const backdrop = declarationBlock(
      appCss,
      '[data-shell="mobile"] .tm-icon-editor-confirm-dialog-backdrop',
    );
    const zIndex = Number(/z-index:\s*(\d+)/.exec(backdrop)?.[1]);
    expect(zIndex).toBeGreaterThan(80);
  });

  it("documents the history tokens that are actually pushed", () => {
    const architecture = readRepoFile("docs/app/architecture.md");
    const history = architecture
      .split("\n")
      .find((line) => line.includes("Mobile history states"));
    expect(history).toBeDefined();
    expect(history).toContain("`tool`");
    expect(history).toContain("`drawer`");
    expect(history).toContain("`icon-sheet`");
    expect(history).toContain("`sheet`");
    expect(history).toContain("Nothing pushes `shell` or `grid`");
    expect(history).toContain("never call `pushState`");
    expect(history).not.toContain("keep the push");
    expect(history).not.toContain("`grid` | `tool`");
  });

  it("keeps the deferred-select lesson with the other 2026-11-29 notes", () => {
    const lessons = readRepoFile("docs/lessons-learned.md");
    const tauri = lessons.indexOf("### 2026-11-29 — Tauri 2.13 cannot link beside the dialog plugin");
    const select = lessons.indexOf("### 2026-11-29 — Deferred select() refocuses a field that Enter just blurred");
    const redesign = lessons.indexOf("### 2026-11-27 — Redesign tokens: one palette, bundled fonts, legacy light bridge");
    expect(tauri).toBeGreaterThanOrEqual(0);
    expect(select).toBeGreaterThan(tauri);
    expect(redesign).toBeGreaterThan(select);
  });
});
