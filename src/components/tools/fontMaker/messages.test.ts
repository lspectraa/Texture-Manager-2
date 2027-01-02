/// <reference types="node" />
import fs from "node:fs";
import path from "node:path";
import i18next, { type TFunction } from "i18next";
import { describe, expect, it } from "vitest";
import { FONT_MAKER_QUALITIES, FONT_MAKER_VIEWS } from "../../../domain/fontMaker";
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
import { FONT_MAKER_ERROR_KEYS, FONT_MAKER_NOT_INSTALLED_PREFIX, fontMakerErrorText } from "./messages";

const repoRoot = path.resolve(__dirname, "../../../..");
const texts = en.tools.fontMaker as unknown as Record<string, unknown>;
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

function screenSources(): string[] {
  const dir = path.join(repoRoot, "src/components/tools/fontMaker");
  return [
    path.join(repoRoot, "src/components/tools/FontMakerToolPanel.tsx"),
    ...fs
      .readdirSync(dir)
      .filter((name) => /\.tsx?$/.test(name) && !name.includes(".test."))
      .map((name) => path.join(dir, name)),
  ];
}

function rustSource(): string {
  const walk = (dir: string): string[] =>
    fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const full = path.join(dir, entry.name);
      return entry.isDirectory() ? walk(full) : entry.name.endsWith(".rs") ? [full] : [];
    });
  // A long sentence is written over several lines in Rust, joined by a backslash.
  return walk(path.join(repoRoot, "src-tauri/src"))
    .map((file) => fs.readFileSync(file, "utf8"))
    .join("\n")
    .replace(/\\\r?\n\s*/g, "");
}

/** A translate function that answers with the key, and with its values after it. */
const echo = ((key: string, values?: Record<string, unknown>) =>
  values ? `${key} ${JSON.stringify(values)}` : key) as unknown as TFunction;

describe("Font Maker texts", () => {
  it("has a text for every key the screen asks for", () => {
    const missing = new Set<string>();
    let seen = 0;
    for (const file of screenSources()) {
      const source = fs.readFileSync(file, "utf8");
      for (const match of source.matchAll(/["'`](?:tools:)?fontMaker\.([A-Za-z0-9_.]+)(\$\{)?/g)) {
        seen += 1;
        const [, key, templated] = match;
        if (templated) {
          // `fontMaker.qualities.${quality}`: the part in front names a group of texts.
          const group = lookup(texts, key.replace(/\.$/, ""));
          if (!group || typeof group !== "object") {
            missing.add(`${key}\${…}`);
          }
        } else if (!hasText(key)) {
          missing.add(key);
        }
      }
    }
    expect(seen).toBeGreaterThan(120);
    expect([...missing]).toEqual([]);
  });

  it("asks for every text it has: none is left over from an earlier draft", () => {
    const sources = screenSources()
      .map((file) => fs.readFileSync(file, "utf8"))
      .join("\n");
    // A group whose last part comes from a value (`qualities.${quality}`) is asked for as a group.
    const groups = [...sources.matchAll(/fontMaker\.([A-Za-z0-9_.]+)\.\$\{/g)].map((match) => match[1]);
    const unused = leaves(texts)
      .map(([key]) => key.replace(/_(one|other)$/, ""))
      .filter((key, index, all) => all.indexOf(key) === index)
      .filter((key) => !sources.includes(`fontMaker.${key}`))
      .filter((key) => !groups.some((group) => key.startsWith(`${group}.`)));
    expect(unused).toEqual([]);
  });

  it("has a text for every value the screen puts into a key", () => {
    const presets = fs.readFileSync(path.join(repoRoot, "src-tauri/src/core/font_maker/presets.rs"), "utf8");
    const presetIds = [...presets.matchAll(/pub const [A-Z]+_PRESET: &str = "([a-z]+)";/g)].map((match) => match[1]);
    expect(presetIds).toEqual(["big", "gold", "chat", "level"]);
    const keys = [
      ...FONT_MAKER_QUALITIES.map((quality) => `qualities.${quality}`),
      ...FONT_MAKER_VIEWS.map((view) => `stage.views.${view}`),
      ...presetIds.map((id) => `presets.names.${id}`),
      ...[100, 200, 300, 400, 500, 600, 700, 800, 900].map((weight) => `font.weights.${weight}`),
      ...["saved", "unsaved", "new"].map((state) => `config.states.${state}`),
      ...["new", "open", "close"].map((reason) => `unsaved.titles.${reason}`),
      ...["empty", "characters", "reserved", "long"].map((problem) => `configs.nameProblems.${problem}`),
      ...Object.values(FONT_MAKER_ERROR_KEYS).map((key) => `errors.${key}`),
      "errors.unknown",
      "errors.fontNotInstalled",
      "errors.aboutSlot",
    ];
    expect(keys.filter((key) => !hasText(key))).toEqual([]);
  });

  it("names the tool in the dock in every language", () => {
    for (const [language, locale] of Object.entries(locales)) {
      const nav = locale.navigation.tools.fontMaker;
      expect(nav.label, language).toBe("Font Maker");
      expect(nav.shortLabel, language).toBe("Font Maker");
      expect(nav.description.length, language).toBeGreaterThan(10);
    }
    // Every language but English says what the tool does in its own words.
    const said = new Set(Object.values(locales).map((locale) => locale.navigation.tools.fontMaker.description));
    expect(said.size).toBe(Object.keys(locales).length);
  });

  it("has the same texts in every language, and none left in English by mistake", () => {
    const english = new Map(leaves(en.tools.fontMaker));
    // What is the same in every language: names of the game's files, of the tool, and bare values.
    const same = /^(SD|HD|UHD|Font Maker|Atlas|\{\{[^}]+\}\}([ :：·/×]+\{\{[^}]+\}\})*( SD \/ \{\{hd\}\} HD \/ \{\{uhd\}\} UHD)?|my-fonts)$/;
    const offenders: string[] = [];
    for (const [language, locale] of Object.entries(locales)) {
      if (language === "en") {
        continue;
      }
      const own = new Map(leaves(locale.tools.fontMaker));
      for (const key of english.keys()) {
        if (!own.has(key)) {
          offenders.push(`${language}: ${key} is missing`);
        }
      }
      for (const [key, text] of own) {
        if (!english.has(key) && !english.has(key.replace(/_(few|many)$/, "_other"))) {
          offenders.push(`${language}: ${key} is not a text of the screen`);
        }
        if (text === english.get(key) && !same.test(text) && text.length > 12) {
          offenders.push(`${language}: ${key} is still English`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it("keeps every placeholder of the English text in every language", () => {
    const english = new Map(leaves(en.tools.fontMaker));
    const placeholders = (text: string): string[] => [...text.matchAll(/\{\{\s*(\w+)\s*\}\}/g)].map((m) => m[1]).sort();
    const offenders: string[] = [];
    for (const [language, locale] of Object.entries(locales)) {
      for (const [key, text] of leaves(locale.tools.fontMaker)) {
        // A form English does not have (`_few`, `_many`) is held against the English `_other` text.
        const wanted = placeholders(english.get(key) ?? english.get(key.replace(/_(few|many)$/, "_other")) ?? "");
        const got = placeholders(text);
        // A language that has one form for every count may leave the count out of the `_one` text.
        const missing = wanted.filter((name) => !got.includes(name) && !(name === "count" && key.endsWith("_one")));
        const extra = got.filter((name) => !wanted.includes(name));
        if (missing.length > 0 || extra.length > 0) {
          offenders.push(`${language}: ${key}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it("has every form of a counted text that the language needs", () => {
    const counted = leaves(en.tools.fontMaker)
      .map(([key]) => key)
      .filter((key) => key.endsWith("_one"))
      .map((key) => key.slice(0, -"_one".length));
    const offenders: string[] = [];
    for (const [language, locale] of Object.entries(locales)) {
      const rules = new Intl.PluralRules(language);
      const forms = new Set<string>();
      for (let count = 0; count <= 1000; count += 1) {
        forms.add(rules.select(count));
      }
      const all = new Map(leaves(locale.tools.fontMaker));
      for (const base of counted) {
        for (const form of forms) {
          if (!all.has(`${base}_${form}`)) {
            offenders.push(`${language}: ${base}_${form}`);
          }
        }
      }
    }
    expect(counted.length).toBeGreaterThanOrEqual(9);
    expect(offenders).toEqual([]);
  });

  it("says a Russian count in Russian, whatever the number", async () => {
    const i18n = i18next.createInstance();
    await i18n.init({
      lng: "ru",
      fallbackLng: "en",
      ns: ["tools"],
      resources: { en: { tools: en.tools }, ru: { tools: ru.tools } },
      interpolation: { escapeValue: false },
    });
    const said = [1, 3, 5, 21, 112].map((count) => i18n.t("tools:fontMaker.generate.fileCount", { count }));
    expect(said).toEqual(["1 файл", "3 файла", "5 файлов", "21 файл", "112 файлов"]);
    expect(i18n.t("tools:fontMaker.generate.title", { count: 3 })).toBe("Сгенерировать 3 шрифта");
  });

  it("never calls the session's fonts icons, and keeps the slots and the files as the game names them", () => {
    const kept = ["bigFont", "goldFont", "chatFont", "gjFont01", "gjFont59", ".fnt", ".png"];
    const english = leaves(en.tools.fontMaker);
    const offenders: string[] = [];
    for (const [language, locale] of Object.entries(locales)) {
      const own = new Map(leaves(locale.tools.fontMaker));
      for (const [key, text] of english) {
        for (const name of kept.filter((word) => text.includes(word))) {
          if (!(own.get(key) ?? "").includes(name)) {
            offenders.push(`${language}: ${key} lost ${name}`);
          }
        }
      }
    }
    expect(offenders).toEqual([]);
  });
});

describe("Font Maker engine messages", () => {
  it("lists only sentences the engine still says", () => {
    const rust = rustSource();
    const sentences = [...Object.keys(FONT_MAKER_ERROR_KEYS), FONT_MAKER_NOT_INSTALLED_PREFIX.trim()];
    expect(sentences.filter((sentence) => !rust.includes(sentence))).toEqual([]);
  });

  it("says a listed refusal in the user's language and any other as the engine wrote it", () => {
    expect(fontMakerErrorText(echo, "this file is not a Font Maker config")).toBe("tools:fontMaker.errors.notAConfig");
    expect(fontMakerErrorText(echo, "  Font Maker is already generating fonts ")).toBe(
      "tools:fontMaker.errors.alreadyGenerating",
    );
    expect(fontMakerErrorText(echo, "")).toBe("tools:fontMaker.errors.unknown");
    expect(fontMakerErrorText(echo, "some new refusal")).toBe("some new refusal");
    expect(fontMakerErrorText(echo, `${FONT_MAKER_NOT_INSTALLED_PREFIX}Baloo 2`)).toBe(
      'tools:fontMaker.errors.fontNotInstalled {"font":"Baloo 2"}',
    );
  });

  it("says which font a refusal of a run is about", async () => {
    const [tooLarge] = Object.entries(FONT_MAKER_ERROR_KEYS).find(([, key]) => key === "pageTooLarge") ?? [];
    for (const [language, locale] of Object.entries(locales)) {
      const i18n = i18next.createInstance();
      await i18n.init({
        lng: language,
        ns: ["tools"],
        resources: { [language]: { tools: locale.tools } },
        interpolation: { escapeValue: false },
      });
      const { errors } = locale.tools.fontMaker;
      const about = (slot: string, reason: string): string =>
        errors.aboutSlot.replace("{{slot}}", slot).replace("{{reason}}", reason);
      expect(fontMakerErrorText(i18n.t, `gjFont07: ${tooLarge}`)).toBe(about("gjFont07", errors.pageTooLarge));
      expect(fontMakerErrorText(i18n.t, `bigFont: ${FONT_MAKER_NOT_INSTALLED_PREFIX}Baloo 2`)).toBe(
        about("bigFont", errors.fontNotInstalled.replace("{{font}}", "Baloo 2")),
      );
      // What is not a slot in front is not taken for one.
      expect(fontMakerErrorText(i18n.t, "myFont: something")).toBe("myFont: something");
    }
  });

  it("shares the refusals about the output folder with Menu Maker, which writes it the same way", () => {
    expect(
      fontMakerErrorText(echo, "Geometry Dash is not configured. Open Settings and set or detect the install path."),
    ).toBe("errors:packInstaller.geometryDashRequired");
  });
});
