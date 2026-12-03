/**
 * @vitest-environment jsdom
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { act, useState, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { GeodeButtonsOptions } from "../../domain/operations";
import { useMobileShellHistory } from "../../hooks/useMobileShellHistory";
import { initAppI18n } from "../../i18n";
import { resetMobileHistoryForTests } from "../../utils/mobileHistory";
import { GeodeButtonsToolPanel } from "./GeodeButtonsToolPanel";

vi.mock("../../services/tauriOperations", () => ({
  isTauriRuntime: () => true,
}));

vi.mock("../../services/tauriPicker", () => ({
  pickUserFile: vi.fn(),
}));

vi.mock("../../services/tauriGeodeButtons", () => ({
  autoSelectGeodeButtonsPlist: async () => "/game/BlankSheet-uhd.plist",
  getGeodeButtonsDefaultInputDir: async () => null,
  getGeodeButtonsTargetIndex: async () => [
    {
      id: "play:primary",
      label: "Play",
      frames: [],
      previewPngDataUrl: null,
    },
  ],
  getGeodeButtonsTemplatePreviewDataUrl: async () => "",
}));

function geodeOptions(): GeodeButtonsOptions {
  return {
    sheetStem: "BlankSheet-uhd",
    templates: {
      familyTemplates: {},
      tabSelected: null,
      tabUnselected: null,
      tabUnselectedDark: null,
    },
    variantRules: [
      { variant: "primary", hsv: { hueDeg: 0, satDelta: 0, valDelta: 0 } },
      { variant: "secondary", hsv: { hueDeg: 0, satDelta: 0, valDelta: 0 } },
      { variant: "darkAqua", hsv: { hueDeg: 0, satDelta: 0, valDelta: 0 } },
      { variant: "darkPurple", hsv: { hueDeg: 0, satDelta: 0, valDelta: 0 } },
      { variant: "gray", hsv: { hueDeg: 0, satDelta: 0, valDelta: 0 } },
      { variant: "error", hsv: { hueDeg: 0, satDelta: 0, valDelta: 0 } },
      { variant: "info", hsv: { hueDeg: 0, satDelta: 0, valDelta: 0 } },
      { variant: "pink", hsv: { hueDeg: 0, satDelta: 0, valDelta: 0 } },
    ],
    familyVariantRules: null,
    sheetConcurrency: 1,
  };
}

let root: Root | null = null;
let container: HTMLDivElement | null = null;

function historyToken(): string | null {
  const state = window.history.state as { tm?: string } | null;
  return state?.tm ?? null;
}

async function flushHistory(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
  await new Promise((resolve) => setTimeout(resolve, 0));
}

async function rewindHistory(): Promise<void> {
  resetMobileHistoryForTests();
  for (let step = 0; step < 40; step += 1) {
    const marker = { rewind: step };
    window.history.replaceState(marker, "");
    window.history.back();
    await flushHistory();
    const state = window.history.state as { rewind?: number } | null;
    if (state?.rewind === step) {
      window.history.replaceState(null, "", "/?shell=mobile");
      resetMobileHistoryForTests();
      return;
    }
  }
  throw new Error("history did not rewind");
}

async function goBack(): Promise<void> {
  await act(async () => {
    window.history.back();
    await flushHistory();
  });
}

function Harness(): ReactElement {
  const nav = useMobileShellHistory(true);
  const [options, setOptions] = useState(geodeOptions);
  return (
    <div>
      <button type="button" onClick={() => nav.navigate("geodeButtons")}>
        Open tool
      </button>
      <div data-tool={nav.selectedTool} />
      {nav.selectedTool === "geodeButtons" ? (
        <GeodeButtonsToolPanel
          inputDir="/game"
          outputDir=""
          options={options}
          onInputDirChange={() => undefined}
          onOutputDirChange={() => undefined}
          onOptionsChange={setOptions}
          pickFolder={async () => undefined}
          geometryDashFound={false}
        />
      ) : null}
    </div>
  );
}

beforeEach(async () => {
  await rewindHistory();
  document.body.replaceChildren();
});

afterEach(async () => {
  await act(async () => {
    root?.unmount();
  });
  root = null;
  container?.remove();
  container = null;
  document.body.replaceChildren();
});

describe("Geode Sprites mobile color sheet", () => {
  it("closes on Back and leaves the tool mounted", async () => {
    await initAppI18n("en");
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root?.render((<Harness />) as ReactElement);
    });
    const openTool = [...document.querySelectorAll("button")].find((button) =>
      button.textContent?.includes("Open tool"),
    );
    await act(async () => {
      (openTool as HTMLButtonElement).click();
    });

    let color: HTMLButtonElement | null = null;
    for (let attempt = 0; attempt < 10; attempt += 1) {
      color = [...document.querySelectorAll("button")].find(
        (button) => button.classList.contains("tm-m-sheet-btn") && !button.hasAttribute("disabled"),
      ) as HTMLButtonElement | undefined ?? null;
      if (color) {
        break;
      }
      await act(async () => {
        await flushHistory();
      });
    }
    if (!color) {
      throw new Error("color button stayed disabled");
    }
    await act(async () => {
      color?.click();
    });
    expect(historyToken()).toBe("sheet");
    expect(document.querySelector(".tm-m-sheet-root")?.getAttribute("aria-hidden")).toBe("false");

    await goBack();
    expect(document.querySelector("[data-tool]")?.getAttribute("data-tool")).toBe("geodeButtons");
    expect(document.querySelector(".tm-m-sheet-root")?.getAttribute("aria-hidden")).toBe("true");
    expect(historyToken()).toBe("tool");

    await goBack();
    expect(document.querySelector("[data-tool]")?.getAttribute("data-tool")).toBe("home");
    expect(historyToken()).toBeNull();
  });
});
