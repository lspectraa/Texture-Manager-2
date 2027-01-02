/// <reference types="node" />
import fs from "node:fs";
import path from "node:path";
import i18next, { type TFunction } from "i18next";
import { describe, expect, it } from "vitest";
import { AUDIO_CATEGORIES, AUDIO_SLOTS } from "../../../domain/audio";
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
import { AUDIO_ERROR_KEYS, AUDIO_FILE_ERROR_KEYS, audioErrorText } from "./messages";

const repoRoot = path.resolve(__dirname, "../../../..");
const locales = { en, es, fr, de, pt, ru, ja, ko, vi, zh };

function leaves(node: unknown, prefix = ""): [string, string][] {
  if (typeof node === "string") {
    return [[prefix, node]];
  }
  return Object.entries((node ?? {}) as Record<string, unknown>).flatMap(([key, value]) =>
    leaves(value, prefix ? `${prefix}.${key}` : key),
  );
}

const english = new Map(leaves(en.tools.audio));
const hasText = (key: string): boolean => english.has(key) || english.has(`${key}_other`);

const sources = [
  "src/components/tools/AudioToolPanel.tsx",
  ...fs
    .readdirSync(path.join(repoRoot, "src/components/tools/audio"))
    .filter((name) => /\.tsx?$/.test(name) && !name.includes(".test."))
    .map((name) => `src/components/tools/audio/${name}`),
]
  .map((file) => fs.readFileSync(path.join(repoRoot, file), "utf8"))
  .join("\n");

/** A translate function that answers with the key, and with its values after it. */
const echo = ((key: string, values?: Record<string, unknown>) =>
  values ? `${key} ${JSON.stringify(values)}` : key) as unknown as TFunction;

describe("the texts of the Audio tool", () => {
  it("are there for every key the screen asks for, and none is left over", () => {
    const asked = [...sources.matchAll(/["'`](?:tools:)?audio\.([A-Za-z0-9_.]+)(\$\{)?/g)].map(
      ([, key, templated]) => ({ key: key.replace(/\.$/, ""), group: templated !== undefined }),
    );
    expect(asked.length).toBeGreaterThan(80);
    const all = [...english.keys()].map((key) => key.replace(/_(one|other)$/, ""));
    expect(asked.filter(({ key, group }) => !(group ? all.some((text) => text.startsWith(`${key}.`)) : hasText(key)))).toEqual([]);
    const unused = all.filter(
      (text) => !asked.some(({ key, group }) => (group ? text.startsWith(`${key}.`) : text === key)),
    );
    expect(unused).toEqual([]);
  });

  it("name every sound and category, and the songs of the levels by their own title", () => {
    expect(AUDIO_SLOTS.filter((slot) => !slot.title).map((slot) => slot.id)).toEqual(
      Object.keys(en.tools.audio.slots),
    );
    expect(AUDIO_SLOTS.filter((slot) => slot.title).every((slot) => slot.category === "levels")).toBe(true);
    expect(Object.keys(en.tools.audio.categories)).toEqual([...AUDIO_CATEGORIES]);
  });

  it("are the same set in every language, with the same values in them", () => {
    const values = (text: string): string[] => [...text.matchAll(/\{\{(\w+)\}\}/g)].map(([, name]) => name).sort();
    const offenders: string[] = [];
    for (const [language, locale] of Object.entries(locales)) {
      const own = new Map(leaves(locale.tools.audio));
      for (const key of english.keys()) {
        if (!own.has(key)) {
          offenders.push(`${language}: ${key} is missing`);
        }
      }
      for (const [key, text] of own) {
        const original = english.get(key) ?? english.get(key.replace(/_(few|many)$/, "_other"));
        if (original === undefined) {
          offenders.push(`${language}: ${key} is not a text of the screen`);
        } else if (values(original).join() !== values(text).join()) {
          offenders.push(`${language}: ${key} has other values`);
        } else if (language !== "en" && text === original && text.length > 12) {
          offenders.push(`${language}: ${key} is still English`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it("have every form of a counted text that the language needs", () => {
    const counted = [...english.keys()].filter((key) => key.endsWith("_one")).map((key) => key.slice(0, -4));
    expect(counted).toHaveLength(5);
    const missing: string[] = [];
    for (const [language, locale] of Object.entries(locales)) {
      const own = new Map(leaves(locale.tools.audio));
      const rules = new Intl.PluralRules(language);
      const forms = new Set(Array.from({ length: 200 }, (_, count) => rules.select(count)));
      for (const base of counted) {
        missing.push(...[...forms].filter((form) => !own.has(`${base}_${form}`)).map((form) => `${language}: ${base}_${form}`));
      }
    }
    expect(missing).toEqual([]);
  });
});

describe("the engine's refusals", () => {
  it("are sentences the engine still says", () => {
    const walk = (dir: string): string[] =>
      fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          return entry.name === "tests" ? [] : walk(full);
        }
        return entry.name.endsWith(".rs") ? [fs.readFileSync(full, "utf8")] : [];
      });
    const rust = [
      ...walk(path.join(repoRoot, "src-tauri/src/core/audio")),
      fs.readFileSync(path.join(repoRoot, "src-tauri/src/core/errors.rs"), "utf8"),
    ].join("\n");
    const sentences = [...Object.keys(AUDIO_ERROR_KEYS), ...Object.keys(AUDIO_FILE_ERROR_KEYS)];
    expect(sentences.filter((sentence) => !rust.includes(sentence))).toEqual([]);
    const keys = [...Object.values(AUDIO_ERROR_KEYS), ...Object.values(AUDIO_FILE_ERROR_KEYS)];
    expect(keys.sort()).toEqual(Object.keys(en.tools.audio.errors).sort());
  });

  it("are said in the user's language, with the file they are about", () => {
    expect(audioErrorText(echo, new Error("operation cancelled"))).toBe("tools:audio.errors.cancelled");
    expect(audioErrorText(echo, "Permission denied (os error 13)")).toBe("Permission denied (os error 13)");
    const i18n = i18next.createInstance();
    void i18n.init({
      lng: "de",
      ns: ["tools"],
      resources: { de: { tools: de.tools } },
      interpolation: { escapeValue: false },
      initAsync: false,
    });
    expect(audioErrorText(i18n.t, "`a b.mp3` cannot be used: there is no sound in it")).toBe(
      "„a b.mp3“ kann nicht benutzt werden: es ist kein Ton darin.",
    );
    expect(audioErrorText(i18n.t, "`x.ogg` was changed in the pack since it was listed here. Read the pack again")).toBe(
      "„x.ogg“ wurde im Pack geändert, seit es hier angezeigt wurde. Es wurde nichts geschrieben.",
    );
    expect(audioErrorText(i18n.t, "`x.ogg` is something new")).toBe("`x.ogg` is something new");
  });
});
