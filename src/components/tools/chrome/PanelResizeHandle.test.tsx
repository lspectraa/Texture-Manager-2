/**
 * @vitest-environment jsdom
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { initAppI18n } from "../../../i18n";
import { APP_LANGUAGES } from "../../../i18n/languages";
import de from "../../../i18n/locales/de";
import en from "../../../i18n/locales/en";
import es from "../../../i18n/locales/es";
import fr from "../../../i18n/locales/fr";
import ja from "../../../i18n/locales/ja";
import ko from "../../../i18n/locales/ko";
import pt from "../../../i18n/locales/pt";
import ru from "../../../i18n/locales/ru";
import vi_ from "../../../i18n/locales/vi";
import zh from "../../../i18n/locales/zh";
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

beforeAll(async () => {
  await initAppI18n("en");
});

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

function pointer(type: string, target: EventTarget, clientX: number) {
  act(() => {
    target.dispatchEvent(
      new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX }),
    );
  });
}

function renderDragHandle(onResize: (width: number) => void) {
  render(
    <PanelResizeHandle
      ariaLabel="Resize panel"
      limits={LIMITS}
      value={300}
      onResize={onResize}
      onReset={() => {}}
    />,
  );
  setPanelWidth(300);
}

describe("PanelResizeHandle drag teardown (Dec7-T5)", () => {
  it("drags while the pointer is down and stops on pointerup", () => {
    const onResize = vi.fn();
    renderDragHandle(onResize);
    pointer("pointerdown", handle(), 500);
    expect(document.documentElement.classList.contains("tm-panel-resizing")).toBe(true);

    pointer("pointermove", window, 450);
    expect(onResize).toHaveBeenLastCalledWith(350);

    pointer("pointerup", window, 450);
    expect(document.documentElement.classList.contains("tm-panel-resizing")).toBe(false);
    pointer("pointermove", window, 400);
    expect(onResize).toHaveBeenCalledTimes(1);
  });

  it("ends the drag when the handle unmounts mid-drag", () => {
    const onResize = vi.fn();
    renderDragHandle(onResize);
    pointer("pointerdown", handle(), 500);
    render(<div />);

    pointer("pointermove", window, 450);
    expect(onResize).not.toHaveBeenCalled();
    expect(document.documentElement.classList.contains("tm-panel-resizing")).toBe(false);
  });

  it("ends the drag when the handle loses pointer capture", () => {
    const onResize = vi.fn();
    renderDragHandle(onResize);
    // jsdom has no pointer capture; give the handle a working one.
    const el = handle() as HTMLElement & {
      setPointerCapture: (id: number) => void;
      hasPointerCapture: (id: number) => boolean;
      releasePointerCapture: (id: number) => void;
    };
    el.setPointerCapture = vi.fn();
    el.hasPointerCapture = vi.fn(() => false);
    el.releasePointerCapture = vi.fn();
    pointer("pointerdown", el, 500);
    expect(el.setPointerCapture).toHaveBeenCalled();

    act(() => {
      el.dispatchEvent(new Event("lostpointercapture"));
    });
    pointer("pointermove", window, 450);
    expect(onResize).not.toHaveBeenCalled();
    expect(document.documentElement.classList.contains("tm-panel-resizing")).toBe(false);
    expect(el.classList.contains("is-dragging")).toBe(false);
  });

  it("ends the drag when the window loses focus", () => {
    const onResize = vi.fn();
    renderDragHandle(onResize);
    pointer("pointerdown", handle(), 500);
    act(() => {
      window.dispatchEvent(new Event("blur"));
    });

    pointer("pointermove", window, 450);
    expect(onResize).not.toHaveBeenCalled();
    expect(document.documentElement.classList.contains("tm-panel-resizing")).toBe(false);
  });
});

describe("PanelResizeHandle keyboard (Dec7-T6)", () => {
  function renderKeys(limits: PanelLimits, value: number | null) {
    const onResize = vi.fn();
    const onReset = vi.fn();
    render(
      <PanelResizeHandle
        ariaLabel="Resize panel"
        limits={limits}
        value={value}
        onResize={onResize}
        onReset={onReset}
      />,
    );
    return { onResize, onReset };
  }

  it("jumps to min on Home and to the window cap on End", () => {
    setInnerWidth(1024);
    const { onResize } = renderKeys(RAIL_LIMITS, 400);
    press("Home");
    expect(onResize).toHaveBeenLastCalledWith(220);
    press("End");
    expect(onResize).toHaveBeenLastCalledWith(563);
  });

  it("resets to the CSS default on Enter and on double-click", () => {
    const { onResize, onReset } = renderKeys(LIMITS, 400);
    press("Enter");
    expect(onReset).toHaveBeenCalledTimes(1);
    act(() => {
      handle().dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true }));
    });
    expect(onReset).toHaveBeenCalledTimes(2);
    expect(onResize).not.toHaveBeenCalled();
  });

  it("treats Up/Down as aliases for widen/narrow, with Shift for the large step", () => {
    const { onResize } = renderKeys(LIMITS, 300);
    press("ArrowUp");
    expect(onResize).toHaveBeenLastCalledWith(316);
    press("ArrowDown", { shiftKey: true });
    expect(onResize).toHaveBeenLastCalledWith(252);
    press("ArrowRight");
    expect(onResize).toHaveBeenLastCalledWith(284);
  });

  it("ignores other keys", () => {
    const { onResize, onReset } = renderKeys(LIMITS, 300);
    press("a");
    press("Tab");
    expect(onResize).not.toHaveBeenCalled();
    expect(onReset).not.toHaveBeenCalled();
  });

  it("announces the width with units in aria-valuetext", () => {
    renderKeys(LIMITS, 300);
    expect(handle().getAttribute("aria-valuetext")).toBe("300 pixels wide");
  });

  it("has sidePanel.resizeValue with a {{px}} placeholder in every locale", () => {
    const locales = { de, en, es, fr, ja, ko, pt, ru, vi: vi_, zh };
    expect(Object.keys(locales).sort()).toEqual(APP_LANGUAGES.map((lang) => lang.code).sort());
    for (const [lang, resources] of Object.entries(locales)) {
      const text = resources.navigation.sidePanel.resizeValue;
      expect(text, lang).toContain("{{px}}");
      expect(resources.navigation.sidePanel.resizeAria, lang).toBeTruthy();
    }
  });
});
