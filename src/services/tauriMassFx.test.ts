import { beforeEach, describe, expect, it, vi } from "vitest";
import { defaultMassFxOptions } from "../domain/massFx";
import { getMassFxPreview } from "./tauriMassFx";

const invoke = vi.hoisted(() => vi.fn());

vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("./tauriOperations", () => ({ isTauriRuntime: () => true }));

const request = { inputDir: "/pack", options: defaultMassFxOptions() };

describe("getMassFxPreview", () => {
  beforeEach(() => {
    invoke.mockReset();
  });

  it("sends the options as they are, sprite types included", async () => {
    const preview = { icons: [] };
    invoke.mockResolvedValue(preview);
    const options = defaultMassFxOptions();
    options.spriteTypes.glow = true;
    expect(await getMassFxPreview({ inputDir: "/pack", options })).toEqual({ preview });
    expect(invoke).toHaveBeenCalledWith("mass_fx_preview_cmd", {
      inputDir: "/pack",
      options,
      refresh: false,
      includeBefore: true,
    });
  });

  it("leaves the pictures without the style out only when it is told to", async () => {
    invoke.mockResolvedValue({ icons: [] });
    await getMassFxPreview({ ...request, includeBefore: false, refresh: true });
    expect(invoke).toHaveBeenLastCalledWith("mass_fx_preview_cmd", {
      ...request,
      refresh: true,
      includeBefore: false,
    });
  });

  it("shows the engine's message without the error kind in front of it", async () => {
    invoke.mockRejectedValue("invalid operation: This style needs too much memory.");
    expect(await getMassFxPreview(request)).toEqual({
      error: "This style needs too much memory.",
    });
  });
});
