// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  FONT_MAKER_MOCK_FULL_FOLDER,
  FONT_MAKER_MOCK_PICKED_CONFIG,
  createFontMakerMock,
} from "../dev/fontMakerMock";
import type {
  FontMakerConfig,
  FontMakerEntry,
  FontMakerGenerateProgress,
  FontMakerGenerateReport,
  FontMakerInfo,
  FontMakerKnownConfigs,
  FontMakerPreviewReport,
  FontMakerStoredConfig,
} from "../domain/fontMaker";
import { FONT_MAKER_ERROR_KEYS, FONT_MAKER_NOT_INSTALLED_PREFIX } from "../components/tools/fontMaker/messages";
import { isTauriRuntime } from "../utils/platform";
import { FONT_MAKER_MOCK_QUERY, fontMakerDevMock } from "./fontMakerDevMock";

vi.mock("../utils/platform", async (original) => ({
  ...(await original<typeof import("../utils/platform")>()),
  isTauriRuntime: vi.fn(() => false),
}));

const SRC = join(process.cwd(), "src");
const RUST = join(process.cwd(), "src-tauri", "src");

const ask = <T>(mock: ReturnType<typeof createFontMakerMock>, command: string, args?: Record<string, unknown>) =>
  mock.invoke(command, args) as Promise<T>;

describe("the stand-in engine of Font Maker", () => {
  beforeEach(() => {
    vi.mocked(isTauriRuntime).mockReturnValue(false);
    window.history.replaceState(null, "", "/");
  });

  it("is not there without the query flag", async () => {
    expect(await fontMakerDevMock()).toBeNull();
  });

  it("is never there in the app, flag or not", async () => {
    window.history.replaceState(null, "", `/?${FONT_MAKER_MOCK_QUERY}=1`);
    vi.mocked(isTauriRuntime).mockReturnValue(true);
    expect(await fontMakerDevMock()).toBeNull();
  });

  it("answers every command of the engine in a browser with the flag", async () => {
    window.history.replaceState(null, "", `/?${FONT_MAKER_MOCK_QUERY}=1`);
    const mock = await fontMakerDevMock();
    expect(mock).not.toBeNull();

    const service = readFileSync(join(SRC, "services", "tauriFontMaker.ts"), "utf8");
    const asked = [...new Set(service.match(/"font_maker_[a-z_]+"/g)?.map((name) => name.slice(1, -1)))];
    // The commands the app registers, so the service asks for none that is not there.
    const registered = [...readFileSync(join(RUST, "font_maker_commands.rs"), "utf8").matchAll(/pub (?:async )?fn (font_maker_[a-z_]+)/g)]
      .map((match) => match[1])
      .sort();
    expect(registered).toHaveLength(10);
    expect([...asked].sort()).toEqual(registered);
    // The run is not a plain command: it reports its progress on the way.
    const answered = new Set([...(mock?.commands ?? []), "font_maker_generate"]);
    expect(asked.filter((command) => !answered.has(command))).toEqual([]);
  });

  it("is reached through its gate only, behind the constant a release build folds away", () => {
    const gate = readFileSync(join(SRC, "services", "fontMakerDevMock.ts"), "utf8");
    expect(gate).toMatch(/import\.meta\.env\.DEV\s*\?\s*\(\)\s*=>\s*import\("\.\.\/dev\/fontMakerMock"\)/);
    // No other import of it in the gate: a plain import would put it into every build.
    expect(gate.match(/dev\/fontMakerMock/g)).toHaveLength(1);
  });

  it("has the engine's slots, presets and limits", async () => {
    const mock = createFontMakerMock();
    const info = await ask<FontMakerInfo>(mock, "font_maker_info");
    expect(info.slots).toHaveLength(62);
    expect(info.slots.filter((slot) => slot.inNewSession).map((slot) => slot.slot)).toEqual([
      "bigFont",
      "goldFont",
      "chatFont",
    ]);
    expect(info.slots.slice(0, 4).map((slot) => slot.characters)).toEqual([98, 96, 634, 67]);
    expect(info.slots[61]).toMatchObject({ slot: "gjFont59", inNewSession: false, preset: "level" });
    expect(info.configExtension).toBe("tm2font");

    // The numbers of the presets are the engine's own: its test says them.
    const presets = readFileSync(join(RUST, "core", "font_maker", "presets.rs"), "utf8");
    expect(presets).toContain("[128, 96, 56, 128]");
    expect(presets).toContain("[101.6, 108.3, 116.1, 117.2]");
    expect(info.presets.map((preset) => preset.id)).toEqual(["big", "gold", "chat", "level"]);
    expect(info.presets.map((preset) => preset.size)).toEqual([128, 96, 56, 128]);
    expect(info.presets.map((preset) => preset.lineHeight)).toEqual([101.6, 108.3, 116.1, 117.2]);
    expect(info.presets.map((preset) => preset.style.effects.map((effect) => effect.type))).toEqual([
      ["stroke", "dropShadow"],
      ["stroke", "gradientOverlay", "dropShadow"],
      [],
      ["stroke", "dropShadow"],
    ]);

    const api = readFileSync(join(RUST, "core", "font_maker", "api.rs"), "utf8");
    const config = readFileSync(join(RUST, "core", "font_maker", "config.rs"), "utf8");
    const limit = (name: string): number => {
      const found = new RegExp(`pub const ${name}: [a-z0-9]+ = ([0-9_.]+);`).exec(`${api}\n${config}`);
      if (!found) {
        throw new Error(`the engine has no ${name}`);
      }
      return Number(found[1].replace(/_/g, ""));
    };
    expect(info.limits).toMatchObject({ minSize: limit("MIN_SIZE"), maxSize: limit("MAX_SIZE") });
  });

  it("starts a session with the three main fonts and no level font", async () => {
    const mock = createFontMakerMock();
    const first = await ask<FontMakerConfig>(mock, "font_maker_new_session");
    const second = await ask<FontMakerConfig>(mock, "font_maker_new_session");
    expect(first.fonts.map((font) => font.slot)).toEqual(["bigFont", "goldFont", "chatFont"]);
    expect(first.fonts.map((font) => font.size)).toEqual([128, 96, 56]);
    expect(first.id).not.toBe(second.id);

    const level = await ask<FontMakerEntry>(mock, "font_maker_slot_entry", { slot: "gjFont07" });
    expect(level).toMatchObject({ slot: "gjFont07", preset: "level", size: 128 });
    await expect(mock.invoke("font_maker_slot_entry", { slot: "myFont" })).rejects.toThrow(
      "this is not a font of the game",
    );
  });

  it("draws a font's sample and its page, and says what the font does not have", async () => {
    const mock = createFontMakerMock();
    const config = await ask<FontMakerConfig>(mock, "font_maker_new_session");
    const [big, , chat] = config.fonts;
    const sample = await ask<FontMakerPreviewReport>(mock, "font_maker_preview", {
      request: { font: big, quality: "hd", view: "sample" },
      place: "stage",
    });
    expect(sample).toMatchObject({ slot: "bigFont", quality: "hd", view: "sample", size: 64, lineHeight: 65, page: null });
    expect(sample.picture.dataUrl.startsWith("data:image/svg+xml")).toBe(true);
    expect(decodeURIComponent(sample.picture.dataUrl)).toContain("LEVEL COMPLETE");

    const page = await ask<FontMakerPreviewReport>(mock, "font_maker_preview", {
      request: { font: big, quality: "uhd", view: "atlas" },
      place: "stage",
    });
    expect(page.page?.file).toBe("bigFont-uhd.png");
    expect(page.characters).toBe(98);
    for (const side of [page.page?.width ?? 0, page.page?.height ?? 0]) {
      expect(Math.log2(side) % 1).toBe(0);
      expect(side).toBeLessThanOrEqual(4096);
    }

    // A font with Latin letters only lacks the Greek and Cyrillic ones of the chat font.
    const latin = { ...chat, font: { family: "Lilita One", weight: 400, italic: false } };
    const fewer = await ask<FontMakerPreviewReport>(mock, "font_maker_preview", {
      request: { font: latin, quality: "sd", view: "sample" },
      place: "stage",
    });
    expect(fewer.missing.length).toBeGreaterThan(100);
    expect(fewer.characters + fewer.missing.length).toBe(634);

    await expect(
      mock.invoke("font_maker_preview", {
        request: { font: { ...big, font: { ...big.font, family: "Pusab" } }, quality: "sd", view: "sample" },
        place: "stage",
      }),
    ).rejects.toThrow(`${FONT_MAKER_NOT_INSTALLED_PREFIX}Pusab`);
  });

  it("writes eighteen files for a new session and a level font only when it was added", async () => {
    const mock = createFontMakerMock();
    const config = await ask<FontMakerConfig>(mock, "font_maker_new_session");
    const steps: FontMakerGenerateProgress[] = [];
    const report = (await mock.generate({ request: { config, name: "my fonts" } }, (step) =>
      steps.push(step),
    )) as FontMakerGenerateReport;
    expect(report.files).toHaveLength(18);
    expect(report.files.some((file) => file.startsWith("gjFont"))).toBe(false);
    expect(report.files).toContain("bigFont-uhd.fnt");
    expect(report.files).toContain("chatFont.png");
    expect(report.fonts.map((font) => font.slot)).toEqual(["bigFont", "goldFont", "chatFont"]);
    expect(report.fonts[0].pages.map((page) => page.quality)).toEqual(["sd", "hd", "uhd"]);
    expect(report.fonts[0].pages.map((page) => page.size)).toEqual([32, 64, 128]);
    expect(steps.map((step) => step.done)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(steps.every((step) => step.total === 9)).toBe(true);
    expect(report.outputDir).toContain("/font-maker/output/my-fonts-");
    expect(report.recordFile).toBe("font-maker-provenance.json");

    const level = await ask<FontMakerEntry>(mock, "font_maker_slot_entry", { slot: "gjFont05" });
    const more = (await mock.generate({ request: { config: { ...config, fonts: [...config.fonts, level] } } }, () => {})) as FontMakerGenerateReport;
    expect(more.files).toHaveLength(24);
    expect(more.files.filter((file) => file.startsWith("gjFont"))).toEqual([
      "gjFont05.fnt",
      "gjFont05.png",
      "gjFont05-hd.fnt",
      "gjFont05-hd.png",
      "gjFont05-uhd.fnt",
      "gjFont05-uhd.png",
    ]);
  });

  it("refuses a run as the engine does, in the engine's words", async () => {
    const mock = createFontMakerMock();
    const config = await ask<FontMakerConfig>(mock, "font_maker_new_session");
    const known = Object.keys(FONT_MAKER_ERROR_KEYS);
    const refusal = async (request: unknown): Promise<string> => {
      try {
        await mock.generate({ request }, () => {});
        return "";
      } catch (error) {
        return error instanceof Error ? error.message : String(error);
      }
    };

    const missing = structuredClone(config);
    missing.fonts[1].font.family = "Pusab";
    expect(await refusal({ config: missing })).toBe(`goldFont: ${FONT_MAKER_NOT_INSTALLED_PREFIX}Pusab`);
    expect(known).toContain(await refusal({ config, outputDir: FONT_MAKER_MOCK_FULL_FOLDER }));
    expect(known).toContain(await refusal({ config: { ...config, fonts: [] } }));

    // A font too large for one page: the refusal names the font.
    const huge = structuredClone(config);
    huge.fonts[2].size = 512;
    const said = await refusal({ config: huge });
    expect(said.startsWith("chatFont: ")).toBe(true);
    expect(known).toContain(said.slice("chatFont: ".length));

    // One run at a time, and a run that is stopped writes nothing.
    const running = refusal({ config });
    expect(known).toContain(await refusal({ config }));
    await mock.invoke("font_maker_cancel");
    expect(await running).toBe("operation cancelled");
    expect(known).toContain("operation cancelled");
  });

  it("saves a config, asks before it replaces one, and opens it again as it was saved", async () => {
    const mock = createFontMakerMock();
    const config = await ask<FontMakerConfig>(mock, "font_maker_new_session");
    config.fonts[0].size = 111;
    config.fonts[2].sampleText = "hello";
    const before = await ask<FontMakerKnownConfigs>(mock, "font_maker_recent_configs");
    expect(before.recent.map((recent) => recent.name)).toEqual(["aurora-pack.tm2font", "level-fonts.tm2font"]);

    const path = `${before.folder}/neon`;
    const saved = await ask<FontMakerStoredConfig>(mock, "font_maker_save_config", { path, config, replace: false });
    expect(saved).toMatchObject({ path: `${path}.tm2font`, name: "neon.tm2font" });
    await expect(mock.invoke("font_maker_save_config", { path, config, replace: false })).rejects.toThrow(
      "a file of this name is already in the folder",
    );
    await mock.invoke("font_maker_save_config", { path, config: { ...config, fonts: config.fonts.slice(0, 3) }, replace: true });
    await expect(mock.invoke("font_maker_save_config", { path: `${before.folder}/`, config, replace: false })).rejects.toThrow(
      "the config needs a file name",
    );

    const opened = await ask<FontMakerStoredConfig>(mock, "font_maker_open_config", { path: saved.path });
    expect(opened.config).toEqual(config);
    const after = await ask<FontMakerKnownConfigs>(mock, "font_maker_recent_configs");
    expect(after.recent[0]).toMatchObject({ name: "neon.tm2font", slots: ["bigFont", "goldFont", "chatFont"] });
    const fewer = await ask<FontMakerKnownConfigs>(mock, "font_maker_forget_recent", { path: saved.path });
    expect(fewer.recent.map((recent) => recent.name)).not.toContain("neon.tm2font");
    // Taken out of the list, the file is still there.
    expect((await ask<FontMakerStoredConfig>(mock, "font_maker_open_config", { path: saved.path })).name).toBe("neon.tm2font");

    await expect(mock.invoke("font_maker_open_config", { path: "/nowhere/x.tm2font" })).rejects.toThrow(
      "this file is not a Font Maker config",
    );
    // What the file dialog answers is a config with a font this computer does not have.
    const shared = await ask<FontMakerStoredConfig>(mock, "font_maker_open_config", { path: mock.pickConfigFile() });
    expect(shared.path).toBe(FONT_MAKER_MOCK_PICKED_CONFIG);
    expect(shared.config.fonts[0].font.family).toBe("Baloo 2");
  });
});
