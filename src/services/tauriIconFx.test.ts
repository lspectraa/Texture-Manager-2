import { beforeEach, describe, expect, it, vi } from "vitest";
import { defaultMassFxOptions } from "../domain/massFx";
import type { IconFxResult, IconFxSprite } from "./tauriIconFx";

const invoke = vi.hoisted(() => vi.fn());

vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("./tauriOperations", () => ({ isTauriRuntime: () => true }));

const options = defaultMassFxOptions();
const result: IconFxResult = { sprites: [], pixelArt: false, block: 1 };
const sprites: IconFxSprite[] = [
  { name: "player_01_001.png", pngDataUrl: "data:image/png;base64,AAAA" },
  { name: "player_01_2_001.png", pngDataUrl: "data:image/png;base64,BBBB" },
];

/** The service with nothing sent yet: what it remembers lives as long as the module. */
async function service(): Promise<typeof import("./tauriIconFx")> {
  vi.resetModules();
  return import("./tauriIconFx");
}

describe("renderIconFx", () => {
  beforeEach(() => {
    invoke.mockReset();
  });

  it("sends the sprites once and their token after that", async () => {
    const { renderIconFx } = await service();
    invoke.mockResolvedValue({ token: "one", result });
    expect(await renderIconFx({ sheet: "player_01-uhd", sprites, options })).toEqual({ result });
    expect(invoke).toHaveBeenLastCalledWith("icon_fx_draw_cmd", {
      sheet: "player_01-uhd",
      sprites,
      options,
    });

    // The same sprites in another array, as a new render of the editor makes them.
    const again = sprites.map((sprite) => ({ ...sprite }));
    expect(await renderIconFx({ sheet: "player_01-uhd", sprites: again, options })).toEqual({
      result,
    });
    expect(invoke).toHaveBeenCalledTimes(2);
    expect(invoke).toHaveBeenLastCalledWith("icon_fx_draw_cmd", {
      sheet: "player_01-uhd",
      token: "one",
      options,
    });
  });

  it("sends the sprites again when one of them has changed", async () => {
    const { renderIconFx } = await service();
    invoke.mockResolvedValue({ token: "one", result });
    await renderIconFx({ sheet: "a", sprites, options });
    for (const changed of [
      [sprites[0], { ...sprites[1], pngDataUrl: "data:image/png;base64,CCCC" }],
      [sprites[0], { ...sprites[1], name: "player_01_glow_001.png" }],
      [sprites[0]],
    ]) {
      invoke.mockClear();
      invoke.mockResolvedValue({ token: "two", result });
      await renderIconFx({ sheet: "a", sprites: changed, options });
      expect(invoke).toHaveBeenCalledTimes(1);
      expect(invoke).toHaveBeenLastCalledWith("icon_fx_draw_cmd", {
        sheet: "a",
        sprites: changed,
        options,
      });
      invoke.mockResolvedValue({ token: "one", result });
      await renderIconFx({ sheet: "a", sprites, options });
    }
  });

  it("sends the sprites again when the engine no longer holds them", async () => {
    const { renderIconFx } = await service();
    invoke.mockResolvedValueOnce({ token: "one", result });
    await renderIconFx({ sheet: "a", sprites, options });

    invoke.mockResolvedValueOnce({ token: "one", result: null });
    invoke.mockResolvedValueOnce({ token: "two", result });
    expect(await renderIconFx({ sheet: "a", sprites, options })).toEqual({ result });
    expect(invoke.mock.calls.slice(1)).toEqual([
      ["icon_fx_draw_cmd", { sheet: "a", token: "one", options }],
      ["icon_fx_draw_cmd", { sheet: "a", sprites, options }],
    ]);

    // The token of the last answer is the one that counts from here on.
    invoke.mockResolvedValueOnce({ token: "two", result });
    await renderIconFx({ sheet: "a", sprites, options });
    expect(invoke).toHaveBeenLastCalledWith("icon_fx_draw_cmd", {
      sheet: "a",
      token: "two",
      options,
    });
  });

  it("shows the engine's message without the error kind in front of it, and does not ask twice", async () => {
    const { renderIconFx } = await service();
    invoke.mockResolvedValueOnce({ token: "one", result });
    await renderIconFx({ sheet: "a", sprites, options });
    invoke.mockRejectedValueOnce("invalid operation: This style needs too much memory.");
    expect(await renderIconFx({ sheet: "a", sprites, options })).toEqual({
      error: "This style needs too much memory.",
    });
    expect(invoke).toHaveBeenCalledTimes(2);
  });

  it("is an error when the engine has no picture for sprites it was just sent", async () => {
    const { renderIconFx } = await service();
    invoke.mockResolvedValue({ token: "one", result: null });
    const answer = await renderIconFx({ sheet: "a", sprites, options });
    expect(answer).toHaveProperty("error");
    expect(invoke).toHaveBeenCalledTimes(1);
  });
});
