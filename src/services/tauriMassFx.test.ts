import { beforeEach, describe, expect, it, vi } from "vitest";
import { defaultMassFxOptions } from "../domain/massFx";
import { getMassFxPreview } from "./tauriMassFx";

const invoke = vi.hoisted(() => vi.fn());

vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("./tauriOperations", () => ({ isTauriRuntime: () => true }));

const request = { inputDir: "/pack", options: defaultMassFxOptions(), offset: 0, limit: 8 };

describe("getMassFxPreview", () => {
  beforeEach(() => {
    invoke.mockReset();
  });

  it("shows the engine's message without the error kind in front of it", async () => {
    invoke.mockRejectedValue("invalid operation: This style needs too much memory.");
    expect(await getMassFxPreview(request)).toEqual({
      error: "This style needs too much memory.",
    });
  });
});
