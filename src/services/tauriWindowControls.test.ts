import { afterEach, describe, expect, it, vi } from "vitest";

const tauri = vi.hoisted(() => ({
  inside: true,
  handler: null as null | ((event: { preventDefault: () => void }) => void),
  destroyed: 0,
}));

vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({
    onCloseRequested: async (handler: (event: { preventDefault: () => void }) => void) => {
      tauri.handler = handler;
      return () => {
        tauri.handler = null;
      };
    },
    destroy: async () => {
      tauri.destroyed += 1;
    },
  }),
}));
vi.mock("../utils/platform", async (original) => ({
  ...(await original<typeof import("../utils/platform")>()),
  isTauriRuntime: () => tauri.inside,
}));

import { tauriWindowClose } from "./tauriWindowControls";

afterEach(() => {
  tauri.inside = true;
  tauri.handler = null;
  tauri.destroyed = 0;
});

describe("tauriWindowClose", () => {
  it("holds the window open when it is closed, and tells the listener", async () => {
    const asked = vi.fn();
    const unlisten = await tauriWindowClose()?.onCloseRequested(asked);
    // Tauri closes the window after the listener unless it says no.
    const event = { preventDefault: vi.fn() };
    tauri.handler?.(event);
    expect(event.preventDefault).toHaveBeenCalledTimes(1);
    expect(asked).toHaveBeenCalledTimes(1);
    unlisten?.();
    expect(tauri.handler).toBeNull();
  });

  it("closes the window for good with destroy", async () => {
    await tauriWindowClose()?.destroy();
    expect(tauri.destroyed).toBe(1);
  });

  it("is not there in a browser", () => {
    tauri.inside = false;
    expect(tauriWindowClose()).toBeNull();
  });
});
