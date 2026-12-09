/**
 * @vitest-environment jsdom
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PanelResizeHandle } from "./PanelResizeHandle";
import { nextKeyboardWidth, useStoredPanelWidth, type PanelLimits } from "./panelWidth";

const LIMITS: PanelLimits = { key: "texture-manager-2.test-handle-width", min: 220, max: 480 };
const RAIL_LIMITS: PanelLimits = {
  key: "texture-manager-2.test-rail-width",
  min: 220,
  max: 720,
  viewportRatio: 0.55,
};

let container: HTMLDivElement;
let root: Root;
let originalInnerWidth: number;

function setInnerWidth(width: number) {
  Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: width });
}

function handle(): HTMLElement {
  const el = container.querySelector<HTMLElement>(".tm-panel-resize");
  if (!el) {
    throw new Error("handle not rendered");
  }
  return el;
}

function panel(): HTMLElement {
  const el = container.querySelector<HTMLElement>("[data-resize-panel]");
  if (!el) {
    throw new Error("panel not rendered");
  }
  return el;
}

function setPanelWidth(width: number) {
  Object.defineProperty(panel(), "offsetWidth", { configurable: true, value: width });
}

function press(key: string, init: KeyboardEventInit = {}) {
  act(() => {
    handle().dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init }));
  });
}

function render(ui: React.ReactNode) {
  act(() => {
    root.render(<div data-resize-panel="">{ui}</div>);
  });
}

/** The handle wired to the real storage hook, like every panel in the app. */
function StatefulPanel({ limits }: { limits: PanelLimits }) {
  const stored = useStoredPanelWidth(limits);
  return (
    <PanelResizeHandle
      ariaLabel="Resize panel"
      limits={limits}
      value={stored.width}
      onResize={stored.setWidth}
      onReset={stored.reset}
    />
  );
}

beforeEach(() => {
  window.localStorage.clear();
  originalInnerWidth = window.innerWidth;
  setInnerWidth(1920);
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
  setInnerWidth(originalInnerWidth);
  document.documentElement.classList.remove("tm-panel-resizing");
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("nextKeyboardWidth", () => {
  it("steps from the current width and stays within [min, cap]", () => {
    expect(nextKeyboardWidth(300, 1, false, 220, 480)).toBe(316);
    expect(nextKeyboardWidth(300, -1, false, 220, 480)).toBe(284);
    expect(nextKeyboardWidth(300, 1, true, 220, 480)).toBe(348);
    expect(nextKeyboardWidth(470, 1, false, 220, 480)).toBe(480);
    expect(nextKeyboardWidth(230, -1, true, 220, 480)).toBe(220);
  });
});

describe("PanelResizeHandle value and ARIA (Dec7-T2, Dec7-T3, Dec7-T4)", () => {
  it("steps from the value prop and reports it in aria-valuenow", () => {
    const onResize = vi.fn();
    const view = (value: number) => (
      <PanelResizeHandle
        ariaLabel="Resize panel"
        limits={LIMITS}
        value={value}
        onResize={onResize}
        onReset={() => {}}
      />
    );
    render(view(300));
    expect(handle().getAttribute("aria-valuenow")).toBe("300");

    press("ArrowLeft");
    expect(onResize).toHaveBeenCalledWith(316);

    render(view(316));
    expect(handle().getAttribute("aria-valuenow")).toBe("316");
  });

  it("does not read layout for key steps, so quick presses are never short", () => {
    window.localStorage.setItem(LIMITS.key, "300");
    render(<StatefulPanel limits={LIMITS} />);
    // A width transition would leave offsetWidth behind the state; the handle must not care.
    setPanelWidth(300);
    for (let i = 0; i < 5; i += 1) {
      press("ArrowLeft");
    }
    expect(handle().getAttribute("aria-valuenow")).toBe("380");
    expect(window.localStorage.getItem(LIMITS.key)).toBe("380");
  });

  it("keeps aria-valuenow within the range when the panel is wider than max", () => {
    render(<div />);
    setPanelWidth(1100);
    render(
      <PanelResizeHandle
        ariaLabel="Resize panel"
        limits={LIMITS}
        value={null}
        onResize={() => {}}
        onReset={() => {}}
      />,
    );
    expect(handle().getAttribute("aria-valuemax")).toBe("480");
    expect(handle().getAttribute("aria-valuenow")).toBe("480");
  });

  it("follows the CSS default width through a ResizeObserver", () => {
    let notify: (() => void) | null = null;
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: () => void) {
          notify = callback;
        }
        observe() {}
        disconnect() {}
      },
    );
    render(<div />);
    setPanelWidth(280);
    render(
      <PanelResizeHandle
        ariaLabel="Resize panel"
        limits={LIMITS}
        value={null}
        onResize={() => {}}
        onReset={() => {}}
      />,
    );
    expect(handle().getAttribute("aria-valuenow")).toBe("280");

    setPanelWidth(320);
    act(() => {
      notify?.();
    });
    expect(handle().getAttribute("aria-valuenow")).toBe("320");
  });

  it("updates aria-valuemax and clamps aria-valuenow when the window resizes", () => {
    render(
      <PanelResizeHandle
        ariaLabel="Resize panel"
        limits={RAIL_LIMITS}
        value={700}
        onResize={() => {}}
        onReset={() => {}}
      />,
    );
    expect(handle().getAttribute("aria-valuemax")).toBe("720");
    expect(handle().getAttribute("aria-valuenow")).toBe("700");

    act(() => {
      setInnerWidth(1024);
      window.dispatchEvent(new Event("resize"));
    });
    expect(handle().getAttribute("aria-valuemax")).toBe("563");
    expect(handle().getAttribute("aria-valuenow")).toBe("563");
  });
});
