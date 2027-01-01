/// <reference types="node" />
import fs from "node:fs";
import path from "node:path";
import i18next, { type TFunction } from "i18next";
import { describe, expect, it } from "vitest";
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
import {
  MENU_MAKER_ERROR_KEYS,
  MENU_MAKER_FOLDER_ERROR_KEYS,
  MENU_MAKER_NOTE_CODES,
  groupMenuMakerNotes,
  menuMakerErrorText,
} from "./messages";

const repoRoot = path.resolve(__dirname, "../../../..");
const texts = en.tools.menuMaker as unknown as Record<string, unknown>;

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
  const dir = path.join(repoRoot, "src/components/tools/menuMaker");
  return [
    path.join(repoRoot, "src/components/tools/MenuMakerToolPanel.tsx"),
    ...fs
      .readdirSync(dir)
      .filter((name) => /\.tsx?$/.test(name) && !name.includes(".test."))
      .map((name) => path.join(dir, name)),
  ];
}

/** A translate function that answers with the key, and with its values after it. */
const echo = ((key: string, values?: Record<string, unknown>) =>
  values ? `${key} ${JSON.stringify(values)}` : key) as unknown as TFunction;

describe("Menu Maker texts", () => {
  it("has a text for every key the screen asks for", () => {
    const missing = new Set<string>();
    let seen = 0;
    for (const file of screenSources()) {
      const source = fs.readFileSync(file, "utf8");
      for (const match of source.matchAll(/["'`](?:tools:)?menuMaker\.([A-Za-z0-9_.]+)(\$\{)?/g)) {
        seen += 1;
        const [, key, templated] = match;
        if (templated) {
          // `menuMaker.states.${state}`: the part in front names a group of texts.
          const group = lookup(texts, key.replace(/\.$/, ""));
          if (!group || typeof group !== "object") {
            missing.add(`${key}\${…}`);
          }
        } else if (!hasText(key)) {
          missing.add(key);
        }
      }
    }
    expect(seen).toBeGreaterThan(300);
    expect([...missing]).toEqual([]);
  });

  it("has a text for every value the screen puts into a key", () => {
    const catalog = JSON.parse(
      fs.readFileSync(path.join(repoRoot, "src-tauri/resources/menu-maker/catalog.json"), "utf8"),
    ) as { families: { id: string }[]; kinds: { id: string }[]; shapes: { id: string }[] | Record<string, unknown> };
    const geode = fs.readFileSync(path.join(repoRoot, "src-tauri/src/core/menu_maker/geode.rs"), "utf8");
    const geodeKinds = [...geode.matchAll(/id: "(geode\.[A-Za-z]+)"/g)].map((match) => match[1]);
    expect(geodeKinds.length).toBeGreaterThanOrEqual(8);

    const keys = [
      ...catalog.families.map((family) => `families.${family.id}`),
      "families.geode",
      ...[...catalog.kinds.map((kind) => kind.id), ...geodeKinds, "geode.other"].map(
        (id) => `kinds.${id.replace(/\./g, "_")}`,
      ),
      ...["circle", "roundedSquare", "card", "cross", "long", "tab", "none", "art"].map((shape) => `shapes.${shape}`),
      ...["normal", "on", "off", "disabled", "mod"].map((state) => `states.${state}`),
      ...["sd", "hd", "uhd"].map((quality) => `qualities.${quality}`),
      ...["compose", "baseOnly", "symbolOnly", "keepOriginal", "customArt"].flatMap((mode) => [
        `mode.options.${mode}`,
        `mode.hints.${mode}`,
      ]),
      ...["notInV1", "keepOriginal", "noTemplate", "noArt", "nothingToDraw"].map((reason) => `keep.${reason}`),
      ...["hue", "saturation", "brightness"].map((slider) => `template.${slider}`),
      ...["none", "horizontal", "vertical", "both"].map((flip) => `symbol.flips.${flip}`),
      ...[100, 200, 300, 400, 500, 600, 700, 800, 900].map((weight) => `label.weights.${weight}`),
      ...["strong", "fair", "weak"].map((match) => `symbols.match.${match}`),
      ...["gameInstall", "folder"].map((kind) => `bar.source.${kind}`),
      ...["global", "family", "kind", "group", "buttons"].map((type) => `scope.types.${type}`),
      ...["ownWork", "freeLicense", "permission", "unknown"].flatMap((origin) => [
        `credit.origins.${origin}.label`,
        `credit.origins.${origin}.hint`,
      ]),
      ...["author", "license", "source", "note"].flatMap((field) => [`credit.${field}`, `credit.${field}Placeholder`]),
      ...MENU_MAKER_NOTE_CODES.flatMap((code) => [`notes.${code}.title`, `notes.${code}.help`]),
      ...Object.values(MENU_MAKER_ERROR_KEYS).map((key) => `errors.${key}`),
      ...Object.values(MENU_MAKER_FOLDER_ERROR_KEYS).map((key) => `errors.${key}`),
    ];
    expect(keys.filter((key) => !hasText(key))).toEqual([]);
  });

  it("says symbols, never icons, in every language", () => {
    // What each language calls an icon. Menu Maker's texts must not use it.
    const banned: Record<string, RegExp> = {
      en: /\bicons?\b/i,
      es: /\b[ií]conos?\b/i,
      fr: /ic[oô]nes?/i,
      de: /\bicons?\b/i,
      pt: /[ií]cones?/i,
      ru: /иконк|значок|значк/i,
      ja: /アイコン/,
      ko: /아이콘/,
      vi: /\bicon\b|biểu tượng/i,
      zh: /图标|圖標/,
    };
    const locales = { en, es, fr, de, pt, ru, ja, ko, vi, zh };
    const offenders: string[] = [];
    for (const [language, locale] of Object.entries(locales)) {
      for (const [key, text] of leaves(locale.tools.menuMaker)) {
        // The kind `geode.iconSelect` is Geode's name for a button of the game's icon kit.
        if (banned[language].test(text)) {
          offenders.push(`${language}: ${key}: ${text}`);
        }
      }
      const nav = locale.navigation.tools.menuMaker;
      for (const text of [nav.label, nav.shortLabel, nav.description]) {
        if (banned[language].test(text)) {
          offenders.push(`${language}: navigation: ${text}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it("keeps every placeholder of the English text in every language", () => {
    const locales = { es, fr, de, pt, ru, ja, ko, vi, zh };
    const english = new Map(leaves(en.tools.menuMaker));
    const placeholders = (text: string): string[] => [...text.matchAll(/\{\{\s*(\w+)\s*\}\}/g)].map((m) => m[1]).sort();
    const offenders: string[] = [];
    for (const [language, locale] of Object.entries(locales)) {
      for (const [key, text] of leaves(locale.tools.menuMaker)) {
        // A form English does not have (`_few`, `_many`) is held against the English `_other` text.
        const wanted = placeholders(english.get(key) ?? english.get(key.replace(/_(few|many)$/, "_other")) ?? "");
        // A language that has one form for every count may leave the count out of the `_one` text.
        const got = placeholders(text);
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
    // i18next asks for `_few` in Russian for 3 and does not go on to `_other`: without the form the
    // text comes out in English. Counts on this screen stay far below a million.
    const locales = { en, es, fr, de, pt, ru, ja, ko, vi, zh };
    // A counted text is one that English has a form for one of (`kinds.geode_other` is a kind's name).
    const counted = leaves(en.tools.menuMaker)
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
      const all = new Map(leaves(locale.tools.menuMaker));
      for (const base of counted) {
        for (const form of forms) {
          if (!all.has(`${base}_${form}`)) {
            offenders.push(`${language}: ${base}_${form}`);
          }
        }
      }
    }
    expect(counted.length).toBeGreaterThan(15);
    expect(new Intl.PluralRules("ru").select(3)).toBe("few");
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
    const said = [1, 3, 5, 21, 112].map((count) => i18n.t("tools:menuMaker.scope.buttons", { count }));
    expect(said).toEqual(["1 кнопка", "3 кнопки", "5 кнопок", "21 кнопка", "112 кнопок"]);
  });
});

describe("Menu Maker engine messages", () => {
  it("lists only sentences the engine still says", () => {
    const rustDir = path.join(repoRoot, "src-tauri/src");
    const walk = (dir: string): string[] =>
      fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
        const full = path.join(dir, entry.name);
        return entry.isDirectory() ? walk(full) : entry.name.endsWith(".rs") ? [full] : [];
      });
    // A long sentence is written over several lines in Rust, joined by a backslash.
    const rust = walk(rustDir)
      .map((file) => fs.readFileSync(file, "utf8"))
      .join("\n")
      .replace(/\\\r?\n\s*/g, "");
    const sentences = [...Object.keys(MENU_MAKER_ERROR_KEYS), ...Object.keys(MENU_MAKER_FOLDER_ERROR_KEYS)];
    const gone = sentences.filter((sentence) => !rust.includes(sentence));
    expect(gone).toEqual([]);
  });

  it("says a listed refusal in the user's language and any other as the engine wrote it", () => {
    expect(menuMakerErrorText(echo, "This picture is empty.")).toBe("tools:menuMaker.errors.pictureEmpty");
    expect(menuMakerErrorText(echo, "  Menu Maker is already generating a pack ")).toBe(
      "tools:menuMaker.errors.alreadyGenerating",
    );
    expect(menuMakerErrorText(echo, "")).toBe("tools:menuMaker.errors.unknown");
    expect(menuMakerErrorText(echo, "some new refusal")).toBe("some new refusal");
    expect(
      menuMakerErrorText(echo, "Geometry Dash is not configured. Open Settings and set or detect the install path."),
    ).toBe("errors:packInstaller.geometryDashRequired");
    expect(menuMakerErrorText(echo, "nothing was generated. the disk is full")).toBe(
      'tools:menuMaker.errors.nothingGenerated {"reason":"the disk is full"}',
    );
  });

  it("says where the files of an earlier pack are, in every language", async () => {
    const folder = "/home/me/out & more/.tm2-menu-maker-1-0.partial/replaced";
    const [recovery, busy, notUndone] = Object.keys(MENU_MAKER_FOLDER_ERROR_KEYS);
    const locales = { en, es, fr, de, pt, ru, ja, ko, vi, zh };
    for (const [language, locale] of Object.entries(locales)) {
      const i18n = i18next.createInstance();
      await i18n.init({
        lng: language,
        ns: ["tools"],
        resources: { [language]: { tools: locale.tools } },
        interpolation: { escapeValue: false },
      });
      const { errors } = locale.tools.menuMaker;
      const say = (error: string): string => menuMakerErrorText(i18n.t, error);
      expect(say(`${recovery}${folder}`)).toBe(errors.outputRecovery.replace("{{folder}}", folder));
      expect(say(`${busy}${folder}`)).toBe(errors.outputBusy.replace("{{folder}}", folder));
      // The reason behind the folder is in the user's language too, where there is a text for it.
      const withReason = (reason: string): string =>
        errors.outputNotUndone.replace("{{folder}}", folder).replace("{{reason}}", reason);
      const [changed] = Object.entries(MENU_MAKER_ERROR_KEYS).find(([, key]) => key === "outputChanged") ?? [];
      expect(say(`${notUndone}${folder}\ninvalid path: ${changed}`)).toBe(withReason(errors.outputChanged));
      expect(say(`${notUndone}${folder}\nio error: no space left on device`)).toBe(
        withReason("no space left on device"),
      );
    }
  });

  it("groups a run's notes by kind, warnings first, each button and subject once", () => {
    const groups = groupMenuMakerNotes([
      { code: "symbolSetFallback", level: "info", sprite: "a.png", message: "", subject: "lucide:x" },
      { code: "unknownSource", level: "warning", sprite: "b.png", message: "", subject: "user:1" },
      { code: "unknownSource", level: "warning", sprite: "b.png", message: "", subject: "user:1" },
      { code: "unknownSource", level: "warning", sprite: "c.png", message: "", subject: "user:2" },
      { code: "trademark", level: "warning", sprite: "d.png", message: "", subject: null },
    ]);
    expect(groups.map((group) => group.code)).toEqual(["unknownSource", "trademark", "symbolSetFallback"]);
    expect(groups[0].sprites).toEqual(["b.png", "c.png"]);
    expect(groups[0].subjects).toEqual(["user:1", "user:2"]);
    expect(groups[2].level).toBe("info");
  });
});
