/// <reference types="node" />
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

const read = (file: string): string => fs.readFileSync(path.resolve(__dirname, file), "utf8");

describe("the Unsaved button of the Icon Editor", () => {
  it("does not write in the accent, which is its own fill in the dark theme", () => {
    const rule = /hud-save--unsaved:not\(:disabled\) \{([^}]*)\}/.exec(read("tool-page-icon-editor.css"))?.[1];
    expect(rule).toContain("background: var(--acc-fill)");
    expect(rule).toMatch(/(^|\s)color: #0a1a16;/);
  });
});
