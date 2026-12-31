import { beforeEach, describe, expect, it, vi } from "vitest";
import { addCustomPattern, listCustomPatterns, removeCustomPattern } from "./tauriCustomPatterns";

const mocks = vi.hoisted(() => ({ invoke: vi.fn(), isTauri: true }));

vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.invoke }));
vi.mock("./tauriOperations", () => ({ isTauriRuntime: () => mocks.isTauri }));

const pattern = { id: "a".repeat(32), name: "Lava", width: 8, height: 4, thumb: "data:," };

describe("custom patterns service", () => {
  beforeEach(() => {
    mocks.invoke.mockReset();
    mocks.isTauri = true;
  });

  it("lists, adds and removes with the commands of the app", async () => {
    mocks.invoke.mockResolvedValueOnce([pattern]);
    expect(await listCustomPatterns()).toEqual({ patterns: [pattern] });
    mocks.invoke.mockResolvedValueOnce(pattern);
    expect(await addCustomPattern("/pictures/lava.png")).toEqual({ pattern });
    mocks.invoke.mockResolvedValueOnce(null);
    expect(await removeCustomPattern(pattern.id)).toBeNull();
    expect(mocks.invoke.mock.calls).toEqual([
      ["custom_patterns_list_cmd"],
      ["custom_pattern_add_cmd", { sourcePath: "/pictures/lava.png" }],
      ["custom_pattern_remove_cmd", { id: pattern.id }],
    ]);
  });

  it("shows the engine's message without the error kind in front of it", async () => {
    mocks.invoke.mockRejectedValue("invalid operation: This picture is empty.");
    const refused = { error: "This picture is empty." };
    expect(await listCustomPatterns()).toEqual(refused);
    expect(await addCustomPattern("/pictures/empty.png")).toEqual(refused);
    expect(await removeCustomPattern(pattern.id)).toEqual(refused);
  });

  it("has nothing to list outside the app", async () => {
    mocks.isTauri = false;
    expect(await listCustomPatterns()).toBeNull();
    expect(mocks.invoke).not.toHaveBeenCalled();
  });
});
