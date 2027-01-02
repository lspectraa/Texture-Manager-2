// @vitest-environment jsdom
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  MenuMakerAssetRecord,
  MenuMakerButtonPreview,
  MenuMakerCatalog,
  MenuMakerCreditsPreview,
  MenuMakerProject,
} from "../domain/menuMaker";
import { isTauriRuntime } from "../utils/platform";
import { MENU_MAKER_MOCK_QUERY, menuMakerDevMock } from "./menuMakerDevMock";

vi.mock("../utils/platform", async (original) => ({
  ...(await original<typeof import("../utils/platform")>()),
  isTauriRuntime: vi.fn(() => false),
}));

const SRC = join(process.cwd(), "src");

const sources = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      return sources(path);
    }
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });

describe("the stand-in engine of Menu Maker", () => {
  beforeEach(() => {
    vi.mocked(isTauriRuntime).mockReturnValue(false);
    window.history.replaceState(null, "", "/");
  });

  it("is not there without the query flag", async () => {
    expect(await menuMakerDevMock()).toBeNull();
  });

  it("is never there in the app, flag or not", async () => {
    window.history.replaceState(null, "", `/?${MENU_MAKER_MOCK_QUERY}=1`);
    vi.mocked(isTauriRuntime).mockReturnValue(true);
    expect(await menuMakerDevMock()).toBeNull();
  });

  it("answers every command of the engine in a browser with the flag", async () => {
    window.history.replaceState(null, "", `/?${MENU_MAKER_MOCK_QUERY}=1`);
    const mock = await menuMakerDevMock();
    expect(mock).not.toBeNull();

    const service = readFileSync(join(SRC, "services", "tauriMenuMaker.ts"), "utf8");
    const asked = [...new Set(service.match(/"menu_maker_[a-z_]+"/g)?.map((name) => name.slice(1, -1)))];
    expect(asked.length).toBeGreaterThan(30);
    // The run is not a plain command: it reports its progress on the way.
    const answered = new Set([...(mock?.commands ?? []), "menu_maker_generate"]);
    expect(asked.filter((command) => !answered.has(command))).toEqual([]);

    // With the app's own catalog, not a copy of it.
    const catalog = (await mock?.invoke("menu_maker_catalog")) as MenuMakerCatalog;
    expect(catalog.sprites).toHaveLength(732);
    expect(catalog.kinds).toHaveLength(52);
  }, 30_000);

  it("credits the pictures a template has for a quality, as the engine does", async () => {
    window.history.replaceState(null, "", `/?${MENU_MAKER_MOCK_QUERY}=1`);
    const mock = await menuMakerDevMock();
    const invoke = <T>(command: string, args: Record<string, unknown>): Promise<T> =>
      (mock as NonNullable<typeof mock>).invoke(command, args) as Promise<T>;
    const add = (name: string, origin: string): Promise<MenuMakerAssetRecord> =>
      invoke("menu_maker_library_import", {
        path: `/pictures/${name}.svg`,
        request: { kind: "template", name, credit: { origin } },
      });
    const template = await add("Own circle", "ownWork");
    const forHd = await add("Circle for HD", "unknown");
    const forSd = await add("Circle for SD", "ownWork");
    await invoke("menu_maker_library_update", {
      id: template.id,
      update: { template: { ...template.template, qualities: { hd: forHd.id, sd: forSd.id } } },
    });
    const empty = await invoke<MenuMakerProject>("menu_maker_new_project", { name: "Qualities" });
    const sprite = "GJ_infoBtn_001.png";
    const project = { ...empty, global: { template: { shapes: { circle: template.id } } } };

    const unknownAt = async (quality: string): Promise<[string[] | undefined, (string | null)[]]> => {
      const [drawn] = await invoke<MenuMakerButtonPreview[]>("menu_maker_preview", {
        project,
        request: { quality, sprites: [sprite] },
      });
      const unknown = drawn.notes.filter((note) => note.code === "unknownSource");
      return [drawn.used?.templatePictures, unknown.map((note) => note.subject)];
    };
    expect(await unknownAt("uhd")).toEqual([[], []]);
    expect(await unknownAt("hd")).toEqual([[forHd.id], [forHd.id]]);
    expect(await unknownAt("sd")).toEqual([[forSd.id], []]);

    const credits = await invoke<MenuMakerCreditsPreview>("menu_maker_credits_preview", { project });
    for (const name of ["Own circle", "Circle for HD", "Circle for SD"]) {
      expect(credits.text).toContain(`"${name}" (template)`);
    }
    // A pack with no SD sheets has nothing of the picture for SD.
    const folder = { ...project, source: { kind: "folder", path: "/packs/mine" } };
    const fewer = await invoke<MenuMakerCreditsPreview>("menu_maker_credits_preview", { project: folder });
    expect(fewer.text).toContain("Circle for HD");
    expect(fewer.text).not.toContain("Circle for SD");
  }, 30_000);

  it("is reached from one place only, behind the constant a release build folds away", () => {
    const reaching = sources(SRC)
      .filter((path) => !path.startsWith(join(SRC, "dev") + sep))
      .filter((path) => /(?:from\s+|import\()\s*["'][^"']*\/dev\//.test(readFileSync(path, "utf8")))
      .map((path) => relative(SRC, path).split(sep).join("/"))
      .sort();
    // Each stand-in engine has one gate, and nothing else of the app reaches into `src/dev`.
    expect(reaching).toEqual(["services/fontMakerDevMock.ts", "services/menuMakerDevMock.ts"]);

    const gate = readFileSync(join(SRC, "services", "menuMakerDevMock.ts"), "utf8");
    expect(gate).toMatch(/import\.meta\.env\.DEV\s*\?\s*\(\)\s*=>\s*import\("\.\.\/dev\/menuMakerMock"\)/);
    // No other import of it in the gate: a plain import would put it into every build.
    expect(gate.match(/dev\/menuMakerMock/g)).toHaveLength(1);
  });

  it("draws every picture itself: no picture file is part of it", () => {
    const pictures = (dir: string): string[] =>
      readdirSync(dir).flatMap((name) => {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) {
          return pictures(path);
        }
        return /\.(png|jpe?g|webp|gif|plist|svg|zip)$/i.test(name) ? [path] : [];
      });
    expect(pictures(join(SRC, "dev"))).toEqual([]);
  });
});
