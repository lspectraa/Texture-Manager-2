/**
 * @vitest-environment jsdom
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { act, useState, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defaultMenuRecolorOptions } from "../../domain/menuRecolor";
import { useMobileShellHistory } from "../../hooks/useMobileShellHistory";
import { initAppI18n } from "../../i18n";
import { resetMobileHistoryForTests } from "../../utils/mobileHistory";
import { MenuRecolorToolPanel } from "./MenuRecolorToolPanel";

const mocks = vi.hoisted(() => ({
  discoverMenuRecolorSprites: vi.fn(),
}));

vi.mock("../../services/tauriOperations", () => ({
  isTauriRuntime: () => true,
}));

vi.mock("../../services/tauriMenuRecolor", () => ({
  discoverMenuRecolorSprites: (...args: unknown[]) => mocks.discoverMenuRecolorSprites(...args),
  getMenuRecolorDefaultInput: () => Promise.resolve(null),
  loadMenuRecolorThumbs: () => Promise.resolve([]),
}));

class ResizeObserverStub {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

let root: Root | null = null;
let container: HTMLDivElement | null = null;
let latestOptions = defaultMenuRecolorOptions();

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
  const [options, setOptions] = useState(latestOptions);
  return (
    <div>
      <button type="button" onClick={() => nav.navigate("menuRecolor")}>
        Open tool
      </button>
      <button type="button" onClick={() => nav.openMobileSideRail()}>
        Report
      </button>
      <div data-tool={nav.selectedTool} />
      <div data-report={nav.mobileSideOpen ? "open" : "closed"} />
      {nav.selectedTool === "menuRecolor" ? (
        <MenuRecolorToolPanel
          inputDir="/pack"
          outputDir=""
          options={options}
          onInputDirChange={() => undefined}
          onOutputDirChange={() => undefined}
          onOptionsChange={(next) => {
            latestOptions = next;
            setOptions(next);
          }}
          pickFolder={async () => undefined}
          geometryDashFound
        />
      ) : null}
    </div>
  );
}

function buttonByText(text: string): HTMLButtonElement {
  const button = [...document.querySelectorAll("button")].find((candidate) =>
    candidate.textContent?.includes(text),
  );
  if (!(button instanceof HTMLButtonElement)) {
    throw new Error(`missing button: ${text}`);
  }
  return button;
}

async function clickButton(text: string): Promise<void> {
  await act(async () => {
    buttonByText(text).click();
  });
}

async function renderHarness(): Promise<void> {
  await initAppI18n("en");
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root?.render((<Harness />) as ReactElement);
  });
  await clickButton("Open tool");
  for (let attempt = 0; attempt < 10; attempt += 1) {
    if (document.querySelector('[aria-label="Play"]')) {
      return;
    }
    await act(async () => {
      await flushHistory();
    });
  }
  throw new Error("sprite tile did not render");
}

async function setHue(value: string): Promise<void> {
  const input = document.querySelector(".tm-menu-recolor-channels input[type='range']");
  if (!(input instanceof HTMLInputElement)) {
    throw new Error("missing hue slider");
  }
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    setter?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

beforeEach(async () => {
  vi.stubGlobal("ResizeObserver", ResizeObserverStub);
  latestOptions = defaultMenuRecolorOptions();
  mocks.discoverMenuRecolorSprites.mockReset();
  mocks.discoverMenuRecolorSprites.mockResolvedValue([
    {
      id: "play-btn",
      name: "Play",
      relativePath: "Play.png",
      tags: [],
      sheetStem: "BlankSheet-uhd",
    },
  ]);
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
  vi.unstubAllGlobals();
});

describe("Menu Recolor mobile color sheet", () => {
  it("closes on Back and leaves the tool mounted", async () => {
    await renderHarness();
    await clickButton("Color");
    expect(historyToken()).toBe("sheet");
    expect(document.querySelector(".tm-m-sheet-root")?.getAttribute("aria-hidden")).toBe("false");

    await goBack();
    expect(document.querySelector("[data-tool]")?.getAttribute("data-tool")).toBe("menuRecolor");
    expect(document.querySelector(".tm-m-sheet-root")?.getAttribute("aria-hidden")).toBe("true");
    expect(historyToken()).toBe("tool");

    await goBack();
    expect(document.querySelector("[data-tool]")?.getAttribute("data-tool")).toBe("home");
    expect(historyToken()).toBeNull();
  });

  it("lets Back close a report opened above the color sheet first", async () => {
    await renderHarness();
    await clickButton("Color");
    expect(historyToken()).toBe("sheet");
    await clickButton("Report");
    expect(historyToken()).toBe("drawer");
    expect(document.querySelector("[data-report]")?.getAttribute("data-report")).toBe("open");

    await goBack();
    expect(historyToken()).toBe("sheet");
    expect(document.querySelector("[data-report]")?.getAttribute("data-report")).toBe("closed");
    expect(document.querySelector(".tm-m-sheet-root")?.getAttribute("aria-hidden")).toBe("false");
    expect(document.querySelector("[data-tool]")?.getAttribute("data-tool")).toBe("menuRecolor");

    await goBack();
    expect(historyToken()).toBe("tool");
    expect(document.querySelector(".tm-m-sheet-root")?.getAttribute("aria-hidden")).toBe("true");
  });

  it("keeps the selected sprite when the color button opens the sheet", async () => {
    await renderHarness();
    const tile = document.querySelector('[aria-label="Play"]');
    if (!(tile instanceof HTMLElement)) {
      throw new Error("missing tile");
    }
    await act(async () => {
      tile.click();
    });
    expect(tile.className).toContain("is-selected");
    expect(latestOptions.overrides["play-btn"]?.mode).toBe("custom");

    const colorButton = buttonByText("Color");
    await act(async () => {
      colorButton.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true }));
    });
    expect(tile.className).toContain("is-selected");

    await act(async () => {
      colorButton.click();
    });
    await setHue("40");

    expect(latestOptions.overrides["play-btn"]?.mode).toBe("custom");
    if (latestOptions.overrides["play-btn"]?.mode !== "custom") {
      throw new Error("expected a custom override");
    }
    expect(latestOptions.overrides["play-btn"].recipe.bands.red.hueDeg).toBe(40);
    expect(latestOptions.recipe.bands.red.hueDeg).toBe(0);
  });

  it("summarizes the active band instead of always showing red", async () => {
    await renderHarness();
    await clickButton("Color");
    const green = document.querySelector('.tm-menu-recolor-swatch[title="Green"]');
    if (!(green instanceof HTMLButtonElement)) {
      throw new Error("missing green band");
    }
    await act(async () => {
      green.click();
    });
    await setHue("40");
    expect(buttonByText("Color").textContent).toContain("+40");
  });
});
