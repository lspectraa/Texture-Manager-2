/**
 * @vitest-environment jsdom
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { act, useState, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mobileHistoryDepth, resetMobileHistoryForTests } from "../utils/mobileHistory";
import { useMobileBackLayer } from "./useMobileBackLayer";
import { useMobileShellHistory } from "./useMobileShellHistory";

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

/**
 * jsdom calls capture listeners on `window` first. Browsers (and Android WebView) call
 * them in the order they were added, which puts the shell before any open layer.
 */
function callListenersInBrowserOrder(): void {
  for (const method of ["addEventListener", "removeEventListener"] as const) {
    const original = window[method].bind(window) as typeof window.addEventListener;
    vi.spyOn(window, method).mockImplementation(((
      type: string,
      listener: EventListener,
      options?: boolean | AddEventListenerOptions,
    ) => {
      original(type, listener, type === "popstate" ? false : options);
    }) as typeof window.addEventListener);
  }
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

function LayerView({ onClose }: { onClose: () => void }): ReactElement {
  const close = useMobileBackLayer(true, onClose);
  return (
    <button type="button" data-layer onClick={close}>
      Close view
    </button>
  );
}

function ShellHarness(): ReactElement {
  const nav = useMobileShellHistory(true);
  const [layer, setLayer] = useState(false);
  return (
    <div>
      <button type="button" onClick={() => nav.navigate("splitter")}>
        Open tool
      </button>
      <button type="button" onClick={() => nav.navigate("home")}>
        Home
      </button>
      <button type="button" onClick={() => nav.openMobileSideRail()}>
        Report
      </button>
      <button type="button" onClick={() => setLayer(true)}>
        Open view
      </button>
      {layer ? <LayerView onClose={() => setLayer(false)} /> : null}
      <div data-tool={nav.selectedTool} />
      <div data-report={nav.mobileSideOpen ? "open" : "closed"} />
    </div>
  );
}

function tool(): string | null {
  return document.querySelector("[data-tool]")?.getAttribute("data-tool") ?? null;
}

function report(): string | null {
  return document.querySelector("[data-report]")?.getAttribute("data-report") ?? null;
}

async function click(name: string): Promise<void> {
  const button = [...document.querySelectorAll("button")].find((candidate) =>
    candidate.textContent?.includes(name),
  );
  if (!(button instanceof HTMLButtonElement)) {
    throw new Error(`missing button: ${name}`);
  }
  await act(async () => {
    button.click();
    await flushHistory();
  });
}

async function renderHarness(): Promise<void> {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root?.render((<ShellHarness />) as ReactElement);
  });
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
  vi.restoreAllMocks();
});

describe.each(["jsdom", "browser"])("mobile shell history, %s listener order", (order) => {
  beforeEach(() => {
    if (order === "browser") {
      callListenersInBrowserOrder();
    }
  });

  it("closes the report sheet without pushing another entry", async () => {
    await renderHarness();
    await click("Open tool");
    expect(historyToken()).toBe("tool");
    await click("Report");
    expect(historyToken()).toBe("drawer");
    expect(report()).toBe("open");
    const lengthAfterOpen = window.history.length;

    for (let cycle = 0; cycle < 3; cycle += 1) {
      await goBack();
      expect(historyToken()).toBe("tool");
      expect(report()).toBe("closed");
      expect(tool()).toBe("splitter");
      await click("Report");
      expect(historyToken()).toBe("drawer");
      expect(window.history.length).toBe(lengthAfterOpen);
    }
  });

  it("lands Home on the root entry for the pill and for hardware Back", async () => {
    await renderHarness();
    await click("Open tool");
    await click("Home");
    expect(tool()).toBe("home");
    expect(historyToken()).toBeNull();
    const lengthAtHome = window.history.length;
    await goBack();
    expect(historyToken()).toBeNull();
    expect(tool()).toBe("home");
    expect(window.history.length).toBe(lengthAtHome);

    await click("Open tool");
    await goBack();
    expect(tool()).toBe("home");
    expect(historyToken()).toBeNull();
    await goBack();
    expect(historyToken()).toBeNull();
    expect(tool()).toBe("home");
  });

  it("sends Escape home onto the root entry", async () => {
    await renderHarness();
    await click("Open tool");
    expect(historyToken()).toBe("tool");
    await act(async () => {
      document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      await flushHistory();
    });
    expect(tool()).toBe("home");
    expect(historyToken()).toBeNull();
  });

  it("closes a view inside the tool with Back or its button, and keeps the tool open", async () => {
    const layerOpen = (): boolean => document.querySelector("[data-layer]") !== null;
    await renderHarness();
    await click("Open tool");
    await click("Open view");
    expect(historyToken()).toBe("sheet");

    await click("Report");
    await goBack();
    expect(report()).toBe("closed");
    expect(layerOpen()).toBe(true);
    await goBack();
    expect(layerOpen()).toBe(false);
    expect(tool()).toBe("splitter");
    expect(historyToken()).toBe("tool");

    await click("Open view");
    await click("Close view");
    expect(layerOpen()).toBe(false);
    expect(tool()).toBe("splitter");
    expect(historyToken()).toBe("tool");
    await goBack();
    expect(tool()).toBe("home");
    expect(historyToken()).toBeNull();
    expect(mobileHistoryDepth()).toBe(0);
  });
});
