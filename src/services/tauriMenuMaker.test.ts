import { beforeEach, describe, expect, it, vi } from "vitest";
import type { MenuMakerProject } from "../domain/menuMaker";

const invoke = vi.hoisted(() => vi.fn());
const listen = vi.hoisted(() => vi.fn());
const runtime = vi.hoisted(() => ({ tauri: true }));

vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@tauri-apps/api/event", () => ({ listen }));
vi.mock("./tauriOperations", () => ({ isTauriRuntime: () => runtime.tauri }));

import {
  MENU_MAKER_PROGRESS_EVENT,
  generateMenuMakerPack,
  getMenuMakerOriginalSprites,
  getMenuMakerPresetSymbols,
  menuFxStackOfStyle,
  previewMenuMakerButtons,
  previewMenuMakerCredits,
  resetMenuMakerSymbols,
  resolveMenuMakerButtons,
  saveMenuFxStyle,
  saveMenuMakerProject,
} from "./tauriMenuMaker";
import { MASS_FX_STYLE_DEFAULTS } from "../domain/massFx";

const project = { schema: 1, id: "menu-1", name: "Menu" } as MenuMakerProject;

describe("Menu Maker commands", () => {
  beforeEach(() => {
    invoke.mockReset();
    listen.mockReset();
    runtime.tauri = true;
  });

  it("sends each command the arguments the engine reads", async () => {
    invoke.mockResolvedValue([]);
    await getMenuMakerPresetSymbols();
    expect(invoke).toHaveBeenLastCalledWith("menu_maker_preset_symbols", { symbolSet: null });
    await getMenuMakerPresetSymbols("lucide");
    expect(invoke).toHaveBeenLastCalledWith("menu_maker_preset_symbols", { symbolSet: "lucide" });

    await resolveMenuMakerButtons(project);
    expect(invoke).toHaveBeenLastCalledWith("menu_maker_resolve", { project, sprites: null });
    await resolveMenuMakerButtons(project, ["GJ_infoBtn_001.png"]);
    expect(invoke).toHaveBeenLastCalledWith("menu_maker_resolve", {
      project,
      sprites: ["GJ_infoBtn_001.png"],
    });

    const request = { sprites: ["GJ_infoBtn_001.png"], quality: "hd" as const };
    await previewMenuMakerButtons(project, request);
    expect(invoke).toHaveBeenLastCalledWith("menu_maker_preview", { project, request });

    const originals = { sprites: ["GJ_infoBtn_001.png"], quality: "uhd" as const, maxSide: 96 };
    await getMenuMakerOriginalSprites(project, originals);
    expect(invoke).toHaveBeenLastCalledWith("menu_maker_original_sprites", { project, request: originals });
    await previewMenuMakerCredits(project);
    expect(invoke).toHaveBeenLastCalledWith("menu_maker_credits_preview", { project });

    await resetMenuMakerSymbols(project, ["GJ_infoBtn_001.png"]);
    expect(invoke).toHaveBeenLastCalledWith("menu_maker_reset_symbols", {
      project,
      sprites: ["GJ_infoBtn_001.png"],
      force: false,
    });

    await saveMenuMakerProject("preset", project);
    expect(invoke).toHaveBeenLastCalledWith("menu_maker_save_project", { kind: "preset", project });

    await saveMenuFxStyle("Neon", MASS_FX_STYLE_DEFAULTS);
    expect(invoke).toHaveBeenLastCalledWith("menu_maker_style_save", {
      id: null,
      name: "Neon",
      style: MASS_FX_STYLE_DEFAULTS,
    });
    await menuFxStackOfStyle(MASS_FX_STYLE_DEFAULTS, ["stroke", "dropShadow#2"]);
    expect(invoke).toHaveBeenLastCalledWith("menu_maker_style_to_stack", {
      style: MASS_FX_STYLE_DEFAULTS,
      clear: ["stroke", "dropShadow#2"],
    });
  });

  it("gives the value, or the engine's message without the error kind in front of it", async () => {
    invoke.mockResolvedValueOnce([{ sprite: "a" }]);
    expect(await getMenuMakerPresetSymbols()).toEqual({ ok: true, value: [{ sprite: "a" }] });
    invoke.mockRejectedValueOnce("invalid path: the output folder already has files in it");
    expect(await saveMenuMakerProject("project", project)).toEqual({
      ok: false,
      unavailable: false,
      error: "the output folder already has files in it",
    });
  });

  it("says there is no engine outside the app and asks nothing", async () => {
    runtime.tauri = false;
    expect(await resolveMenuMakerButtons(project)).toEqual({
      ok: false,
      unavailable: true,
      error: "",
    });
    expect(await generateMenuMakerPack({ project })).toEqual({
      ok: false,
      unavailable: true,
      error: "",
    });
    expect(invoke).not.toHaveBeenCalled();
    expect(listen).not.toHaveBeenCalled();
  });

  it("passes a run's progress on and stops listening when the run ends, however it ends", async () => {
    const unlisten = vi.fn();
    let heard: ((event: { payload: unknown }) => void) | undefined;
    listen.mockImplementation(async (_event: string, handler: (event: { payload: unknown }) => void) => {
      heard = handler;
      return unlisten;
    });
    const report = { outputDir: "/out", generated: 3 };
    invoke.mockImplementation(async () => {
      heard?.({ payload: { sheetsDone: 1, sheetsTotal: 2, sheet: "GJ_GameSheet03-uhd" } });
      return report;
    });
    const seen: unknown[] = [];
    const answer = await generateMenuMakerPack({ project }, (progress) => seen.push(progress));
    expect(answer).toEqual({ ok: true, value: report });
    expect(listen).toHaveBeenCalledWith(MENU_MAKER_PROGRESS_EVENT, expect.any(Function));
    expect(seen).toEqual([{ sheetsDone: 1, sheetsTotal: 2, sheet: "GJ_GameSheet03-uhd" }]);
    expect(invoke).toHaveBeenCalledWith("menu_maker_generate", { request: { project } });
    expect(unlisten).toHaveBeenCalledTimes(1);

    invoke.mockRejectedValueOnce("invalid operation: Menu Maker is already generating a pack");
    const failed = await generateMenuMakerPack({ project });
    expect(failed).toEqual({
      ok: false,
      unavailable: false,
      error: "Menu Maker is already generating a pack",
    });
    expect(unlisten).toHaveBeenCalledTimes(2);
  });
});
