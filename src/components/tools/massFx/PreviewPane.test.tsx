/**
 * @vitest-environment jsdom
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defaultMassFxOptions, type MassFxOptions } from "../../../domain/massFx";
import { initAppI18n } from "../../../i18n";
import type { MassFxPreview, MassFxPreviewRequest } from "../../../services/tauriMassFx";
import { PreviewPane } from "./PreviewPane";

const requests: MassFxPreviewRequest[] = [];

vi.mock("../../../services/tauriMassFx", () => ({
  getMassFxPreview: async (request: MassFxPreviewRequest) => {
    requests.push(request);
    const preview: MassFxPreview = {
      icons: [
        {
          sheet: "player_01",
          frame: "player_01_001.png",
          before: "data:image/png;base64,",
          after: "data:image/png;base64,",
          width: 1,
          height: 1,
          pixelArt: false,
          block: 1,
        },
      ],
      sheetCount: 1,
      offset: request.offset,
      quality: "uhd",
    };
    return { preview };
  },
}));

/** The pause the pane waits after a change before it asks for a picture. */
const PAUSE_MS = 200;

let root: Root | null = null;
let container: HTMLDivElement | null = null;

async function show(options: MassFxOptions): Promise<void> {
  await act(async () => {
    root?.render(<PreviewPane inputDir="/pack" options={options} />);
  });
}

async function wait(ms: number): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

function reloadButton(): HTMLButtonElement {
  const found = document.querySelector<HTMLButtonElement>('button[aria-label="Reload"]');
  if (!found) throw new Error("missing Reload");
  return found;
}

/** The options with another layer opacity, as a move of that slider gives. */
function withOpacity(opacity: number): MassFxOptions {
  const options = defaultMassFxOptions();
  options.style.blending.opacity = opacity;
  return options;
}

beforeEach(async () => {
  await initAppI18n("en");
  vi.useFakeTimers();
  requests.length = 0;
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  root = null;
  container?.remove();
  container = null;
  vi.useRealTimers();
});

describe("Mass FX preview", () => {
  it("asks for a picture once the changes have paused, and reads the pack again only on Reload", async () => {
    await show(withOpacity(100));
    await wait(PAUSE_MS - 1);
    expect(requests).toHaveLength(0);
    await wait(1);
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({ inputDir: "/pack", offset: 0, refresh: false });

    await act(async () => {
      reloadButton().click();
    });
    await wait(PAUSE_MS);
    expect(requests).toHaveLength(2);
    expect(requests[1].refresh).toBe(true);

    // The reload is spent: the next change of the style reads nothing from disk again.
    await show(withOpacity(90));
    await wait(PAUSE_MS);
    expect(requests).toHaveLength(3);
    expect(requests[2].refresh).toBe(false);
  });

  it("keeps a Reload when a slider moves before its request has gone out", async () => {
    await show(withOpacity(100));
    await wait(PAUSE_MS);
    expect(requests).toHaveLength(1);

    await act(async () => {
      reloadButton().click();
    });
    await wait(PAUSE_MS / 2);
    // The slider moves during the pause: the request that was waiting is put off.
    await show(withOpacity(80));
    await wait(PAUSE_MS / 2);
    await show(withOpacity(60));
    expect(requests).toHaveLength(1);

    await wait(PAUSE_MS);
    expect(requests).toHaveLength(2);
    expect(requests[1].options.style.blending.opacity).toBe(60);
    expect(requests[1].refresh).toBe(true);

    await show(withOpacity(40));
    await wait(PAUSE_MS);
    expect(requests).toHaveLength(3);
    expect(requests[2].refresh).toBe(false);
  });
});
