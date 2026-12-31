/**
 * @vitest-environment jsdom
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  MASS_FX_SPRITE_TYPES,
  defaultMassFxEffect,
  defaultMassFxOptions,
  type MassFxOptions,
} from "../../../domain/massFx";
import { addToCustomPatterns, removeFromCustomPatterns } from "../../../hooks/useCustomPatterns";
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
/** While set, the engine answers only when the test says so, in the order it was asked. */
let held = false;
let answers: ((fail?: boolean) => Promise<void>)[] = [];

vi.mock("../../../services/tauriMassFx", () => ({
  getMassFxPreview: (request: MassFxPreviewRequest) => {
    requests.push(request);
    const preview: MassFxPreview = {
      icons: sheets.map(([sheet, quality]) => ({
        sheet,
        frame: `${sheet}_001.png`,
        // As the engine does: without those pictures unless they are asked for.
        before: request.includeBefore === false ? "" : "data:image/png;base64,",
        after: `data:image/png;base64,${request.options.style.blending.opacity}`,
        width: 1,
        height: 1,
        pixelArt: false,
        block: 1,
        quality,
      })),
    };
    if (!held) {
      return Promise.resolve({ preview });
    }
    return new Promise((resolve, reject) => {
      answers.push(async (fail) => {
        await act(async () => {
          if (fail) reject(new Error("no answer"));
          else resolve({ preview });
          // The answer is shown and painted, and the question that waited for that goes out.
          await vi.advanceTimersByTimeAsync(FRAME_MS);
        });
      });
    });
  },
}));

const LAVA = { id: "a".repeat(32), name: "Lava", width: 1, height: 1, thumb: "" };
const WOOD = { ...LAVA, id: "b".repeat(32), name: "Wood" };
vi.mock("../../../services/tauriCustomPatterns", () => ({
  listCustomPatterns: async () => ({ patterns: [LAVA, WOOD] }),
  addCustomPattern: async () => ({ pattern: LAVA }),
  removeCustomPattern: async () => null,
}));

/** How long one answer may take before the pane says that it is busy. */
const BUSY_AFTER_MS = 200;
/** Long enough for the page to paint once: the pane waits for that between two questions. */
const FRAME_MS = 20;

let root: Root | null = null;
let container: HTMLDivElement | null = null;

async function show(options: MassFxOptions): Promise<void> {
  await act(async () => {
    root?.render(<PreviewPane inputDir="/pack" options={options} />);
  });
}

/** A change of the options, and the frame the page paints after it. */
async function change(options: MassFxOptions): Promise<void> {
  await show(options);
  await wait(FRAME_MS);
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

async function showView(name: "After" | "Both" | "Before"): Promise<void> {
  const found = [...document.querySelectorAll<HTMLButtonElement>(".tm-fx-preview-bar button")].find(
    (button) => button.textContent === name,
  );
  if (!found) throw new Error(`missing the view ${name}`);
  await act(async () => {
    found.click();
  });
}

/** The pictures on the tiles, by what they are of. */
const pictures = (): string[] =>
  [...document.querySelectorAll<HTMLImageElement>(".tm-fx-preview-pics img")].map((img) =>
    img.alt.endsWith(" before") ? "before" : `after ${img.src.split(",")[1]}`,
  );

const isBusy = (): boolean =>
  document.querySelector(".tm-fx-preview")?.getAttribute("aria-busy") === "true";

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
  held = false;
  answers = [];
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
  it("asks for a picture at once, and reads the pack again only on Reload", async () => {
    await show(withOpacity(100));
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({ inputDir: "/pack", refresh: false });
    await wait(FRAME_MS);

    await act(async () => {
      reloadButton().click();
    });
    expect(requests).toHaveLength(2);
    expect(requests[1].refresh).toBe(true);
    await wait(FRAME_MS);

    // The reload is spent: the next change of the style reads nothing from disk again.
    await show(withOpacity(90));
    expect(requests).toHaveLength(3);
    expect(requests[2].refresh).toBe(false);
    // Nothing is asked again later on.
    await wait(1000);
    expect(requests).toHaveLength(3);
  });

  it("asks for a new picture when a sprite type is switched on or off", async () => {
    const options = defaultMassFxOptions();
    await change(options);
    for (const [index, type] of MASS_FX_SPRITE_TYPES.entries()) {
      const spriteTypes = { ...options.spriteTypes, [type]: !options.spriteTypes[type] };
      await change({ ...options, spriteTypes });
      expect(requests).toHaveLength(index + 2);
      expect(requests[index + 1].options.spriteTypes).toEqual(spriteTypes);
    }
  });

  it("asks for a new picture when a custom pattern of the style is removed or added again", async () => {
    const overlay = defaultMassFxEffect("patternOverlay");
    const options = defaultMassFxOptions();
    options.style.effects = [
      { ...overlay, fill: { ...overlay.fill, pattern: "custom", customId: LAVA.id } },
    ];
    await change(options);
    expect(requests).toHaveLength(1);
    // A pattern the style does not use is none of its business.
    await act(async () => void (await removeFromCustomPatterns(WOOD.id)));
    await wait(FRAME_MS);
    expect(requests).toHaveLength(1);
    await act(async () => void (await removeFromCustomPatterns(LAVA.id)));
    await wait(FRAME_MS);
    expect(requests).toHaveLength(2);
    await act(async () => void (await addToCustomPatterns("/pictures/lava.png")));
    await wait(FRAME_MS);
    expect(requests).toHaveLength(3);
    expect(requests.map((request) => request.options)).toEqual([options, options, options]);
  });

  it("shows every icon it gets, names their quality and offers no further pages", async () => {
    sheets = [
      ["player_01-uhd", "uhd"],
      ["ship_01-uhd", "uhd"],
    ];
    const note = (): string => document.querySelector(".tm-fx-preview-note")?.textContent ?? "";
    await change(withOpacity(100));
    const names = [...document.querySelectorAll(".tm-fx-preview-name")];
    expect(names.map((node) => node.textContent)).toEqual(["player_01-uhd", "ship_01-uhd"]);
    expect(note()).toBe("First icon of each type · UHD");
    expect(document.querySelectorAll(".tm-fx-preview-actions button")).toHaveLength(1);

    // A type that is only there in a lower quality.
    sheets.push(["swing_01-hd", "hd"]);
    await change(withOpacity(90));
    expect(note()).toBe("First icon of each type · UHD, HD");
  });

  it("has one question out at a time, and asks next about the last change only", async () => {
    held = true;
    await show(withOpacity(100));
    await show(withOpacity(80));
    await show(withOpacity(60));
    await show(withOpacity(40));
    await wait(1000);
    expect(requests.map(({ options }) => options.style.blending.opacity)).toEqual([100]);

    // The answer to the first question is shown while the next one is out: a slider that is
    // dragged gets a picture for every answer, not one at the end.
    await answers[0]();
    expect(pictures()).toEqual(["after 100"]);
    expect(requests.map(({ options }) => options.style.blending.opacity)).toEqual([100, 40]);

    await answers[1]();
    expect(pictures()).toEqual(["after 40"]);
    await wait(1000);
    expect(requests).toHaveLength(2);
  });

  it("lets the page paint an answer before it asks again", async () => {
    await show(withOpacity(100));
    expect(pictures()).toEqual(["after 100"]);
    // The answer is in, but not on screen yet: these changes wait for the frame.
    await show(withOpacity(90));
    await show(withOpacity(80));
    expect(requests).toHaveLength(1);
    await wait(FRAME_MS);
    expect(requests.map(({ options }) => options.style.blending.opacity)).toEqual([100, 80]);
    expect(pictures()).toEqual(["after 80"]);
  });

  it("keeps a Reload for the next request that goes out", async () => {
    held = true;
    await show(withOpacity(100));
    await act(async () => {
      reloadButton().click();
    });
    // The slider moves while the reload waits for the first answer, and takes its place.
    await show(withOpacity(80));
    await show(withOpacity(60));
    expect(requests).toHaveLength(1);
    expect(requests[0].refresh).toBe(false);

    await answers[0]();
    expect(requests).toHaveLength(2);
    expect(requests[1].options.style.blending.opacity).toBe(60);
    expect(requests[1].refresh).toBe(true);

    await answers[1]();
    await show(withOpacity(40));
    expect(requests).toHaveLength(3);
    expect(requests[2].refresh).toBe(false);
  });

  it("asks for the pictures without the style only in a view that shows them", async () => {
    await change(withOpacity(100));
    expect(requests.map(({ includeBefore }) => includeBefore)).toEqual([false]);
    expect(pictures()).toEqual(["after 100"]);

    // The view needs pictures the last answer is without.
    await showView("Both");
    await wait(FRAME_MS);
    expect(requests.map(({ includeBefore }) => includeBefore)).toEqual([false, true]);
    expect(pictures()).toEqual(["before", "after 100"]);

    // These views show nothing the last answer is without.
    await showView("Before");
    expect(pictures()).toEqual(["before"]);
    await showView("After");
    await showView("Both");
    await wait(FRAME_MS);
    expect(requests).toHaveLength(2);

    await change(withOpacity(90));
    expect(requests[2].includeBefore).toBe(true);
    await showView("After");
    await change(withOpacity(80));
    expect(requests.map(({ includeBefore }) => includeBefore)).toEqual([false, true, true, false]);

    // Until the answer with the missing pictures is here, the tile shows the one it has.
    held = true;
    await showView("Both");
    expect(requests).toHaveLength(5);
    expect(requests[4]).toMatchObject({ includeBefore: true, refresh: false });
    expect(pictures()).toEqual(["after 80"]);
    await answers[0]();
    expect(pictures()).toEqual(["before", "after 80"]);
  });

  it("says that it is busy only when one answer takes long", async () => {
    held = true;
    await show(withOpacity(100));
    await wait(BUSY_AFTER_MS - 1);
    expect(isBusy()).toBe(false);
    expect(reloadButton().disabled).toBe(false);
    await wait(1);
    expect(isBusy()).toBe(true);
    expect(reloadButton().disabled).toBe(true);
    await answers[0]();
    expect(isBusy()).toBe(false);

    // Quick answers in a row: the pictures change and nothing blinks.
    for (const [index, opacity] of [90, 80, 70].entries()) {
      await show(withOpacity(opacity));
      await wait(BUSY_AFTER_MS - FRAME_MS - 1);
      await answers[index + 1]();
      expect(isBusy()).toBe(false);
      expect(pictures()).toEqual([`after ${opacity}`]);
    }
  });

  it("shows nothing of a folder that was left before its answer came", async () => {
    held = true;
    await show(withOpacity(100));
    await act(async () => {
      root?.render(<PreviewPane inputDir="" options={withOpacity(100)} />);
    });
    await answers[0]();
    expect(pictures()).toEqual([]);
    expect(document.querySelector(".tm-fx-preview-status")?.textContent).toBe(
      "Choose an input folder to see its icons here.",
    );
  });

  it("says so when the engine cannot be reached, and asks again at the next change", async () => {
    held = true;
    await show(withOpacity(100));
    await answers[0](true);
    expect(pictures()).toEqual([]);
    expect(document.querySelector(".tm-fx-preview-status")?.textContent).toBe(
      "Preview unavailable",
    );
    held = false;
    await change(withOpacity(90));
    expect(pictures()).toEqual(["after 90"]);
  });
});
