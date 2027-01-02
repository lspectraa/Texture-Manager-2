/// <reference types="node" />
import fs from "node:fs";
import path from "node:path";
import type { TFunction } from "i18next";
import { describe, expect, it } from "vitest";
import {
  SHOWCASE_BACKGROUNDS,
  SHOWCASE_FORMATS,
  SHOWCASE_ICON_TYPES,
  SHOWCASE_PRESETS,
  SHOWCASE_SECTIONS,
} from "../../../domain/showcase";
import de from "../../../i18n/locales/de";
import en from "../../../i18n/locales/en";
import es from "../../../i18n/locales/es";
import fr from "../../../i18n/locales/fr";
import ja from "../../../i18n/locales/ja";
import ko from "../../../i18n/locales/ko";
import pt from "../../../i18n/locales/pt";
import ru from "../../../i18n/locales/ru";
import vi from "../../../i18n/locales/vi";
import zh from "../../../i18n/locales/zh";
import { SHOWCASE_ERROR_KEYS, isShowcaseCancelled, showcaseErrorText, showcaseLabels } from "./messages";

const repoRoot = path.resolve(__dirname, "../../../..");
const texts = en.tools.showcase as unknown as Record<string, unknown>;
const locales = { en, es, fr, de, pt, ru, ja, ko, vi, zh };

function lookup(root: unknown, key: string): unknown {
  return key.split(".").reduce<unknown>((node, part) => {
    return node && typeof node === "object" ? (node as Record<string, unknown>)[part] : undefined;
  }, root);
}

/** A text, or a text with a form for one and a form for several. */
function hasText(key: string): boolean {
  return (
    typeof lookup(texts, key) === "string" ||
    (typeof lookup(texts, `${key}_one`) === "string" && typeof lookup(texts, `${key}_other`) === "string")
  );
}

function leaves(node: unknown, prefix = ""): [string, string][] {
  if (typeof node === "string") {
    return [[prefix, node]];
  }
  if (!node || typeof node !== "object") {
    return [];
  }
  return Object.entries(node).flatMap(([key, value]) => leaves(value, prefix ? `${prefix}.${key}` : key));
}

function screenSource(): string {
  const files = fs
    .readdirSync(__dirname)
    .filter((name) => /\.tsx?$/.test(name) && !name.includes(".test."))
    .map((name) => path.join(__dirname, name));
  return [path.join(repoRoot, "src/components/tools/ShowcaseToolPanel.tsx"), ...files]
    .map((file) => fs.readFileSync(file, "utf8"))
    .join("\n");
}

function rustSource(): string {
  const core = path.join(repoRoot, "src-tauri/src/core");
  const engine = path.join(core, "showcase");
  const files = [
    path.join(repoRoot, "src-tauri/src/showcase_commands.rs"),
    path.join(core, "errors.rs"),
    path.join(core, "export_file.rs"),
    ...fs
      .readdirSync(engine)
      .filter((name) => name.endsWith(".rs") && name !== "tests.rs")
      .map((name) => path.join(engine, name)),
  ];
  // A long sentence is written over several lines in Rust, joined by a backslash.
  return files
    .map((file) => fs.readFileSync(file, "utf8"))
    .join("\n")
    .replace(/\\\r?\n\s*/g, "");
}

/** A translate function that answers with the key. */
const echo = ((key: string) => key) as unknown as TFunction;

describe("Showcase texts", () => {
  it("has a text for every key the screen asks for, and none that nobody asks for", () => {
    const source = screenSource();
    const asked = [...source.matchAll(/["'`](?:tools:)?showcase\.([A-Za-z0-9_.]+)(\$\{)?/g)].map(
      ([, key, templated]) => ({ key: key.replace(/\.$/, ""), group: Boolean(templated) }),
    );
    expect(asked.length).toBeGreaterThan(50);
    expect(
      asked.filter(({ key, group }) =>
        group ? typeof lookup(texts, key) !== "object" : !hasText(key),
      ),
    ).toEqual([]);

    const unused = leaves(texts)
      .map(([key]) => key.replace(/_(one|other)$/, ""))
      .filter((key) => !asked.some((used) => (used.group ? key.startsWith(`${used.key}.`) : key === used.key)));
    expect(unused).toEqual([]);
  });

  it("has a text for every value the screen puts into a key", () => {
    const keys = [
      ...SHOWCASE_PRESETS.flatMap((preset) => [`layout.presets.${preset}`, `layout.hints.${preset}`]),
      ...SHOWCASE_SECTIONS.map((section) => `sections.${section}`),
      ...SHOWCASE_ICON_TYPES.map((kind) => `iconTypes.${kind}`),
      ...SHOWCASE_BACKGROUNDS.map((kind) => `background.kinds.${kind}`),
      ...SHOWCASE_FORMATS.map((format) => `export.filters.${format}`),
      ...Object.values(SHOWCASE_ERROR_KEYS).map((key) => `errors.${key}`),
      "errors.unknown",
    ];
    expect(keys.filter((key) => !hasText(key))).toEqual([]);
  });

  it("keeps the same values in the texts of every language", () => {
    const values = (text: string): string[] => [...text.matchAll(/\{\{(\w+)\}\}/g)].map(([, name]) => name).sort();
    const english = new Map(leaves(en.tools.showcase));
    for (const [language, locale] of Object.entries(locales)) {
      for (const [key, text] of leaves(locale.tools.showcase)) {
        // Russian has a form more for a few and for many, where English has one for all of them.
        const source = english.get(key) ?? english.get(key.replace(/_(few|many)$/, "_other"));
        expect(source, `${language}: ${key}`).toBeDefined();
        expect(values(text), `${language}: ${key}`).toEqual(values(source ?? ""));
      }
    }
  });

  it("names the tool in the dock in every language", () => {
    for (const [language, locale] of Object.entries(locales)) {
      const nav = locale.navigation.tools.showcase;
      expect(nav.label, language).toBe("Showcase");
      expect(nav.description.length, language).toBeGreaterThan(8);
      if (locale !== en) {
        expect(nav.description, language).not.toBe(en.navigation.tools.showcase.description);
      }
    }
  });
});

describe("the engine's refusals", () => {
  it("are still written like this in the engine", () => {
    const source = rustSource();
    const gone = Object.keys(SHOWCASE_ERROR_KEYS).filter((sentence) => !source.includes(`"${sentence}"`));
    expect(gone).toEqual([]);
  });

  it("are shown in the language of the app where it has a text", () => {
    expect(showcaseErrorText(echo, " a folder already has this name ")).toBe(
      "tools:showcase.errors.folderInTheWay",
    );
    expect(showcaseErrorText(echo, "")).toBe("tools:showcase.errors.unknown");
    expect(isShowcaseCancelled("operation cancelled")).toBe(true);
    expect(isShowcaseCancelled("no pack is open")).toBe(false);
  });

  it("are shown as they are where it has none, without the user's folders", () => {
    const shown = showcaseErrorText(echo, "No space left on device: /home/someone/secret/out.png");
    expect(shown).toContain("No space left on device");
    expect(shown).not.toContain("/home/someone");
  });
});

describe("the words on the picture", () => {
  it("come in the language of the app, with the icon types in the engine's order", () => {
    const labels = showcaseLabels(echo);
    expect(labels.icons).toBe("tools:showcase.sections.icons");
    expect(labels.watermark).toBe("tools:showcase.watermark");
    expect(labels.iconTypes).toEqual(SHOWCASE_ICON_TYPES.map((kind) => `tools:showcase.iconTypes.${kind}`));
    expect(Object.keys(labels).sort()).toEqual([...SHOWCASE_SECTIONS, "iconTypes", "watermark"].sort());
  });
});
