/**
 * @vitest-environment jsdom
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MASS_FX_SPRITE_TYPES, defaultMassFxOptions, type MassFxOptions } from "../../../domain/massFx";
import { initAppI18n } from "../../../i18n";
import type {
  MassFxPreview,
  MassFxPreviewIcon,
  MassFxPreviewRequest,
} from "../../../services/tauriMassFx";
import { PreviewPane } from "./PreviewPane";

const requests: MassFxPreviewRequest[] = [];
/** The sheets the engine answers with. */
let sheets: [string, MassFxPreviewIcon["quality"]][] = [];

vi.mock("../../../services/tauriMassFx", () => ({
  getMassFxPreview: async (request: MassFxPreviewRequest) => {
    requests.push(request);
    const preview: MassFxPreview = {
      icons: sheets.map(([sheet, quality]) => ({
        sheet,
        frame: `${sheet}_001.png`,
        before: "data:image/png;base64,",
        after: "data:image/png;base64,",
        width: 1,
        height: 1,
        pixelArt: false,
        block: 1,
        quality,
      })),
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
  sheets = [["player_01-uhd", "uhd"]];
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
    expect(requests[0]).toMatchObject({ inputDir: "/pack", refresh: false });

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

  it("asks for a new picture when a sprite type is switched on or off", async () => {
    const options = defaultMassFxOptions();
    await show(options);
    await wait(PAUSE_MS);
    for (const [index, type] of MASS_FX_SPRITE_TYPES.entries()) {
      const spriteTypes = { ...options.spriteTypes, [type]: !options.spriteTypes[type] };
      await show({ ...options, spriteTypes });
      await wait(PAUSE_MS);
      expect(requests).toHaveLength(index + 2);
      expect(requests[index + 1].options.spriteTypes).toEqual(spriteTypes);
    }
  });

  it("shows every icon it gets, names their quality and offers no further pages", async () => {
    sheets = [
      ["player_01-uhd", "uhd"],
      ["ship_01-uhd", "uhd"],
    ];
    const note = (): string => document.querySelector(".tm-fx-preview-note")?.textContent ?? "";
    await show(withOpacity(100));
    await wait(PAUSE_MS);
    const names = [...document.querySelectorAll(".tm-fx-preview-name")];
    expect(names.map((node) => node.textContent)).toEqual(["player_01-uhd", "ship_01-uhd"]);
    expect(note()).toBe("First icon of each type · UHD");
    expect(document.querySelectorAll(".tm-fx-preview-actions button")).toHaveLength(1);

    // A type that is only there in a lower quality.
    sheets.push(["swing_01-hd", "hd"]);
    await show(withOpacity(90));
    await wait(PAUSE_MS);
    expect(note()).toBe("First icon of each type · UHD, HD");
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
