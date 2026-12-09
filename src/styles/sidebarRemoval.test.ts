/// <reference types="node" />
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import de from "../i18n/locales/de";
import en from "../i18n/locales/en";
import es from "../i18n/locales/es";
import fr from "../i18n/locales/fr";
import ja from "../i18n/locales/ja";
import ko from "../i18n/locales/ko";
import pt from "../i18n/locales/pt";
import ru from "../i18n/locales/ru";
import vi from "../i18n/locales/vi";
import zh from "../i18n/locales/zh";

// Nov27-T5: the desktop sidebar (AppSidebar) is gone; the PC shell uses PathHome + PathDock.
const repoRoot = path.resolve(__dirname, "../..");

function allCss(): string {
  const stylesDir = path.join(repoRoot, "src/styles");
  return [
    fs.readFileSync(path.join(repoRoot, "src/App.css"), "utf8"),
    ...fs
      .readdirSync(stylesDir)
      .filter((name) => name.endsWith(".css"))
      .map((name) => fs.readFileSync(path.join(stylesDir, name), "utf8")),
  ].join("\n");
}

describe("sidebar removal leftovers (Nov27-T5)", () => {
  it("has no sidebar or nav-column CSS", () => {
    const css = allCss();
    expect(css).not.toMatch(/\.tm-sidebar/);
    expect(css).not.toContain("--tm-layout-nav-width");
    expect(css).not.toContain("tm-layout-nav-collapsed");
  });

  it("has no sidebar-only navigation strings in any locale", () => {
    const locales = { de, en, es, fr, ja, ko, pt, ru, vi, zh };
    for (const [lang, resources] of Object.entries(locales)) {
      const navigation = resources.navigation as Record<string, unknown>;
      for (const key of ["expandPanelAria", "collapsePanelAria", "homeHint"]) {
        expect(navigation[key], `${lang} navigation.${key}`).toBeUndefined();
      }
    }
  });
});
