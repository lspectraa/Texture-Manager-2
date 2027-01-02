import { beforeEach, describe, expect, it, vi } from "vitest";
import { defaultShowcaseState, type ShowcaseRequestOptions } from "../domain/showcase";

const invoke = vi.hoisted(() => vi.fn());
const listen = vi.hoisted(() => vi.fn());
const runtime = vi.hoisted(() => ({ tauri: true }));

vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@tauri-apps/api/event", () => ({ listen }));
vi.mock("../utils/platform", () => ({ isTauriRuntime: () => runtime.tauri }));

import {
  SHOWCASE_CANCELLED,
  SHOWCASE_DESKTOP_ONLY,
  SHOWCASE_PROGRESS_EVENT,
  closeShowcase,
  exportShowcase,
  openShowcaseFolder,
  previewShowcase,
  scanShowcasePack,
} from "./tauriShowcase";

/** The engine's turns, and `scan` for what a scan answers. */
const engineWith = (scan: () => unknown) => async (command: string) =>
  command === "showcase_begin" ? 7 : command === "showcase_scan" ? scan() : null;
const commands = (): string[] => invoke.mock.calls.map(([command]) => command as string);
const SCAN = ["showcase_begin", "showcase_scan"];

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
    await openShowcaseFolder();
    expect(invoke).toHaveBeenLastCalledWith("showcase_open_folder", undefined);
    await closeShowcase();
    expect(invoke).toHaveBeenLastCalledWith("showcase_close", undefined);
  });

  it("passes on the progress of a scan and stops listening when it ends", async () => {
    const unlisten = vi.fn();
    const progress = vi.fn();
    listen.mockResolvedValue(unlisten);
    const payload = { stage: "planning", done: 3, total: 9 };
    invoke.mockImplementation(
      engineWith(() => {
        const [, handler] = listen.mock.calls[0];
        handler({ payload });
        return { name: "Demo" };
      }),
    );
    await expect(scanShowcasePack("/packs/Demo", progress)).resolves.toEqual({
      ok: true,
      value: { name: "Demo" },
    });
    expect(listen).toHaveBeenCalledWith(SHOWCASE_PROGRESS_EVENT, expect.any(Function));
    expect(invoke).toHaveBeenCalledWith("showcase_scan", { turn: 7, packDir: "/packs/Demo" });
    expect(progress).toHaveBeenCalledWith(payload);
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
    expect(commands()).toEqual(["showcase_close"]);
    closed();
    await scan;
    expect(commands()).toEqual(["showcase_close", ...SCAN]);
  });

  it("does not start a scan that was given up before the engine was asked", async () => {
    const stopped = { ok: false, error: SHOWCASE_CANCELLED };
    const early = new AbortController();
    early.abort();
    await expect(scanShowcasePack("/packs/Demo", undefined, early.signal)).resolves.toEqual(stopped);
    expect(commands()).toEqual([]);

    // The page closes while the engine gives the scan its turn.
    const unlisten = vi.fn();
    listen.mockResolvedValue(unlisten);
    const late = new AbortController();
    invoke.mockImplementation(async (command: string) => {
      if (command === "showcase_begin") {
        late.abort();
        void closeShowcase();
      }
      return 1;
    });
    await expect(scanShowcasePack("/packs/Demo", undefined, late.signal)).resolves.toEqual(stopped);
    expect(commands()).toEqual(["showcase_begin", "showcase_close"]);
    expect(unlisten).toHaveBeenCalledOnce();
  });

  it("cancels a running scan that is given up, and the next one waits for that", async () => {
    let refuse = (_: string): void => undefined;
    invoke.mockImplementation(engineWith(() => new Promise((_, reject) => (refuse = reject))));
    const reading = new AbortController();
    const scan = scanShowcasePack("/packs/Demo", undefined, reading.signal);
    await vi.waitFor(() => expect(commands()).toEqual(SCAN));

    let cancelled = (): void => undefined;
    invoke.mockImplementationOnce(() => new Promise<void>((resolve) => (cancelled = resolve)));
    reading.abort();
    invoke.mockImplementation(engineWith(() => ({ name: "Next" })));
    const next = scanShowcasePack("/packs/Next");
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(commands()).toEqual([...SCAN, "showcase_cancel"]);
    refuse(SHOWCASE_CANCELLED);
    await expect(scan).resolves.toEqual({ ok: false, error: SHOWCASE_CANCELLED });
    cancelled();
    await expect(next).resolves.toEqual({ ok: true, value: { name: "Next" } });
    // A signal that is aborted after its scan ended cancels nothing.
    reading.abort();
    expect(commands()).toEqual([...SCAN, "showcase_cancel", ...SCAN]);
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
