import { beforeEach, describe, expect, it, vi } from "vitest";
import { defaultShowcaseState, type ShowcaseRequestOptions } from "../domain/showcase";

const invoke = vi.hoisted(() => vi.fn());
const listen = vi.hoisted(() => vi.fn());
const runtime = vi.hoisted(() => ({ tauri: true }));

vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@tauri-apps/api/event", () => ({ listen }));
vi.mock("../utils/platform", () => ({ isTauriRuntime: () => runtime.tauri }));

import {
  SHOWCASE_DESKTOP_ONLY,
  SHOWCASE_PROGRESS_EVENT,
  cancelShowcaseScan,
  closeShowcase,
  exportShowcase,
  previewShowcase,
  scanShowcasePack,
} from "./tauriShowcase";

const options = defaultShowcaseState().options as ShowcaseRequestOptions;

describe("Showcase commands", () => {
  beforeEach(() => {
    invoke.mockReset().mockResolvedValue(null);
    listen.mockReset().mockResolvedValue(() => undefined);
    runtime.tauri = true;
  });

  it("sends each command the arguments the engine reads", async () => {
    await previewShowcase(options);
    expect(invoke).toHaveBeenLastCalledWith("showcase_preview", { options });
    const request = { dest: "/out/a.png", format: "png" as const, scale: 200, options };
    await exportShowcase(request);
    expect(invoke).toHaveBeenLastCalledWith("showcase_export", { request });
    await cancelShowcaseScan();
    expect(invoke).toHaveBeenLastCalledWith("showcase_cancel", undefined);
    await closeShowcase();
    expect(invoke).toHaveBeenLastCalledWith("showcase_close", undefined);
  });

  it("passes on the progress of a scan and stops listening when it ends", async () => {
    const unlisten = vi.fn();
    const progress = vi.fn();
    listen.mockResolvedValue(unlisten);
    invoke.mockImplementation(async () => {
      const [, handler] = listen.mock.calls[0];
      handler({ payload: { done: 3, total: 9 } });
      return { name: "Demo" };
    });
    await expect(scanShowcasePack("/packs/Demo", progress)).resolves.toEqual({
      ok: true,
      value: { name: "Demo" },
    });
    expect(listen).toHaveBeenCalledWith(SHOWCASE_PROGRESS_EVENT, expect.any(Function));
    expect(invoke).toHaveBeenCalledWith("showcase_scan", { packDir: "/packs/Demo" });
    expect(progress).toHaveBeenCalledWith({ done: 3, total: 9 });
    expect(unlisten).toHaveBeenCalledOnce();

    invoke.mockRejectedValue("operation cancelled");
    await scanShowcasePack("/packs/Demo");
    expect(unlisten).toHaveBeenCalledTimes(2);
  });

  it("starts no scan before a close that is on its way has ended, or it would end the scan", async () => {
    let closed = (): void => undefined;
    invoke.mockImplementationOnce(() => new Promise<void>((resolve) => (closed = resolve)));
    void closeShowcase();
    const scan = scanShowcasePack("/packs/Demo");
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(invoke.mock.calls.map(([command]) => command)).toEqual(["showcase_close"]);
    closed();
    await scan;
    expect(invoke.mock.calls.map(([command]) => command)).toEqual(["showcase_close", "showcase_scan"]);
  });

  it("answers with the engine's refusal instead of throwing", async () => {
    invoke.mockRejectedValue("invalid path: pack directory does not exist");
    await expect(scanShowcasePack("/gone")).resolves.toEqual({
      ok: false,
      error: "pack directory does not exist",
    });
  });

  it("says that it needs the desktop app in a browser, and calls nothing", async () => {
    runtime.tauri = false;
    const refused = { ok: false, error: SHOWCASE_DESKTOP_ONLY };
    await expect(scanShowcasePack("/packs/Demo")).resolves.toEqual(refused);
    await expect(previewShowcase(options)).resolves.toEqual(refused);
    expect(invoke).not.toHaveBeenCalled();
    expect(listen).not.toHaveBeenCalled();
  });
});
