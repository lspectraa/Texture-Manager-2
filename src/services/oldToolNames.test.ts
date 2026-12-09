/// <reference types="node" />
import fs from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { changeAppLanguage, initAppI18n } from "../i18n";
import { getGeodeButtonsDefaultInputDir } from "./tauriGeodeButtons";

// Nov27-T4: the tools were renamed to "Geode Sprites" and "Converter". Internal ids
// (`geodeButtons`, `convertToNewVersion`) and comments keep the old names; strings a
// user can see must not. Built from parts so this file does not match itself.
const OLD_NAMES = [["Geode", "Buttons"].join(" "), ["Convert", "to", "New", "Version"].join(" ")];

const repoRoot = path.resolve(__dirname, "../..");

function walk(dir: string, extensions: string[]): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      return walk(full, extensions);
    }
    return extensions.some((ext) => entry.name.endsWith(ext)) ? [full] : [];
  });
}

/** String literals on code lines (comment lines and trailing `//` comments dropped). */
function stringLiterals(source: string): string[] {
  const literals: string[] = [];
  let inBlockComment = false;
  for (const rawLine of source.split("\n")) {
    let line = rawLine;
    if (inBlockComment) {
      const end = line.indexOf("*/");
      if (end < 0) {
        continue;
      }
      line = line.slice(end + 2);
      inBlockComment = false;
    }
    const trimmed = line.trim();
    if (trimmed.startsWith("//") || trimmed.startsWith("*")) {
      continue;
    }
    if (trimmed.startsWith("/*")) {
      if (!trimmed.includes("*/")) {
        inBlockComment = true;
      }
      continue;
    }
    for (const match of line.matchAll(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`/g)) {
      literals.push(match[0]);
    }
  }
  return literals;
}

function offenders(files: string[]): string[] {
  const hits: string[] = [];
  for (const file of files) {
    for (const literal of stringLiterals(fs.readFileSync(file, "utf8"))) {
      if (OLD_NAMES.some((name) => literal.includes(name))) {
        hits.push(`${path.relative(repoRoot, file)}: ${literal}`);
      }
    }
  }
  return hits;
}

describe("old tool names in user-facing strings (Nov27-T4)", () => {
  it("are gone from frontend string literals", () => {
    const files = walk(path.join(repoRoot, "src"), [".ts", ".tsx"]).filter(
      (file) => !file.includes(`${path.sep}i18n${path.sep}`),
    );
    expect(files.length).toBeGreaterThan(50);
    expect(offenders(files)).toEqual([]);
  });

  it("are gone from backend string literals", () => {
    const files = walk(path.join(repoRoot, "src-tauri", "src"), [".rs"]);
    expect(files.length).toBeGreaterThan(10);
    expect(offenders(files)).toEqual([]);
  });

  it("are gone from every locale catalog", () => {
    const files = walk(path.join(repoRoot, "src", "i18n", "locales"), [".ts"]);
    expect(offenders(files)).toEqual([]);
  });
});

describe("Geode Sprites runtime errors (Nov27-T4)", () => {
  beforeAll(async () => {
    await initAppI18n("en");
  });

  it("uses the localized tool name outside Tauri", async () => {
    await expect(getGeodeButtonsDefaultInputDir()).rejects.toThrow(
      "Geode Sprites is only available in Tauri runtime.",
    );
    await changeAppLanguage("de");
    await expect(getGeodeButtonsDefaultInputDir()).rejects.toThrow("Geode-Sprites");
    await changeAppLanguage("en");
  });
});
