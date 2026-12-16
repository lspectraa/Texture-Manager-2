/**
 * @vitest-environment jsdom
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { changeAppLanguage, initAppI18n } from "../../i18n";
import { PathDock } from "./PathDock";

let container: HTMLDivElement;
let root: Root;

function scroller(): HTMLElement {
  const el = container.querySelector<HTMLElement>(".tm-dock-scroller");
  if (!el) {
    throw new Error("dock scroller not rendered");
  }
  return el;
}

function enabledChip(): HTMLButtonElement {
  const chip = container.querySelector<HTMLButtonElement>(".tm-dock-scroller .tm-dock-item:not(:disabled)");
  if (!chip) {
    throw new Error("no enabled dock chip");
  }
  return chip;
}

function pointer(type: string, target: EventTarget, clientX: number) {
  act(() => {
    target.dispatchEvent(
      new PointerEvent(type, {
        bubbles: true,
        cancelable: true,
        pointerType: "mouse",
        pointerId: 1,
        button: 0,
        clientX,
      }),
    );
  });
}

function click(target: HTMLElement) {
  act(() => {
    target.click();
  });
}

function renderDock(onNavigate = vi.fn()) {
  act(() => {
    root.render(<PathDock current="home" activeTool={null} onNavigate={onNavigate} />);
  });
  return onNavigate;
}

beforeAll(async () => {
  await initAppI18n("en");
});

beforeEach(() => {
  // jsdom has no pointer capture.
  HTMLElement.prototype.setPointerCapture = vi.fn();
  HTMLElement.prototype.releasePointerCapture = vi.fn();
  HTMLElement.prototype.hasPointerCapture = vi.fn(() => true);
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("PathDock drag-scroll click suppression (Nov27-T2)", () => {
  it("does not eat the next click after a drag ends in pointercancel", () => {
    const onNavigate = renderDock();
    pointer("pointerdown", scroller(), 0);
    pointer("pointermove", scroller(), 20);
    pointer("pointercancel", scroller(), 20);

    click(enabledChip());
    expect(onNavigate).toHaveBeenCalledTimes(1);
  });

  it("does not eat the next click after a drag loses pointer capture", () => {
    const onNavigate = renderDock();
    pointer("pointerdown", scroller(), 0);
    pointer("pointermove", scroller(), 20);
    pointer("lostpointercapture", scroller(), 20);

    click(enabledChip());
    expect(onNavigate).toHaveBeenCalledTimes(1);
  });

  it("swallows only the click that comes with the drag's pointerup", () => {
    vi.useFakeTimers();
    const onNavigate = renderDock();
    pointer("pointerdown", scroller(), 0);
    pointer("pointermove", scroller(), 20);
    pointer("pointerup", scroller(), 20);
    click(enabledChip());
    expect(onNavigate).not.toHaveBeenCalled();

    click(enabledChip());
    expect(onNavigate).toHaveBeenCalledTimes(1);
  });

  it("drops the suppression when a drag's pointerup brings no click", () => {
    vi.useFakeTimers();
    const onNavigate = renderDock();
    pointer("pointerdown", scroller(), 0);
    pointer("pointermove", scroller(), 20);
    // Released outside the strip: no click follows this pointerup.
    pointer("pointerup", scroller(), 20);
    act(() => {
      vi.runAllTimers();
    });

    click(enabledChip());
    expect(onNavigate).toHaveBeenCalledTimes(1);
  });

  it("clears a stale suppression on the next press", () => {
    const onNavigate = renderDock();
    pointer("pointerdown", scroller(), 0);
    pointer("pointermove", scroller(), 20);
    pointer("pointerup", scroller(), 20);
    // A fresh press-and-release on a chip, before any timer has run.
    pointer("pointerdown", enabledChip(), 30);
    pointer("pointerup", enabledChip(), 30);
    click(enabledChip());
    expect(onNavigate).toHaveBeenCalledTimes(1);
  });

  it("still navigates on a plain click with no drag", () => {
    const onNavigate = renderDock();
    pointer("pointerdown", enabledChip(), 10);
    pointer("pointerup", enabledChip(), 11);
    click(enabledChip());
    expect(onNavigate).toHaveBeenCalledTimes(1);
  });
});

describe("PathDock arrow / fade edges (Nov27-T3)", () => {
  type Observed = { callback: ResizeObserverCallback; targets: Element[] };
  let observers: Observed[];
  let size: { scrollWidth: number; clientWidth: number };

  beforeEach(() => {
    observers = [];
    size = { scrollWidth: 500, clientWidth: 500 };
    vi.stubGlobal(
      "ResizeObserver",
      class {
        private entry: Observed;
        constructor(callback: ResizeObserverCallback) {
          this.entry = { callback, targets: [] };
          observers.push(this.entry);
        }
        observe(target: Element) {
          this.entry.targets.push(target);
        }
        unobserve() {}
        disconnect() {
          this.entry.targets = [];
        }
      },
    );
  });

  function sizeScroller() {
    const el = scroller();
    Object.defineProperty(el, "scrollWidth", { configurable: true, get: () => size.scrollWidth });
    Object.defineProperty(el, "clientWidth", { configurable: true, get: () => size.clientWidth });
  }

  function nextArrow(): HTMLButtonElement | null {
    return container.querySelector<HTMLButtonElement>('.tm-dock-arrow[aria-label="Scroll tools right"]');
  }

  function arrowCount(): number {
    return container.querySelectorAll(".tm-dock-arrow").length;
  }

  it("re-checks the edges when the chips change width but the scroller box does not", () => {
    renderDock();
    sizeScroller();
    expect(arrowCount()).toBe(0);

    // Theme switch: chips stop flexing, content overflows, scroller box unchanged.
    size.scrollWidth = 900;
    const chipObserver = observers.find((o) =>
      o.targets.some((target) => target.classList.contains("tm-dock-item")),
    );
    expect(chipObserver).toBeDefined();
    act(() => {
      chipObserver?.callback([], {} as ResizeObserver);
    });
    expect(arrowCount()).toBe(2);
    expect(nextArrow()?.disabled).toBe(false);
  });

  it("re-checks the edges after a language change", async () => {
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
      callback(0);
      return 1;
    });
    renderDock();
    sizeScroller();
    expect(arrowCount()).toBe(0);

    size.scrollWidth = 900;
    await act(async () => {
      await changeAppLanguage("de");
    });
    expect(arrowCount()).toBe(2);
    await act(async () => {
      await changeAppLanguage("en");
    });
  });
});

describe("PathDock tooltips", () => {
  it("shows the themed tooltip instead of a native title", () => {
    renderDock();
    const chips = container.querySelectorAll<HTMLButtonElement>(".tm-dock-item");
    expect(chips.length).toBeGreaterThan(0);
    for (const chip of chips) {
      expect(chip.getAttribute("title")).toBeNull();
    }

    const particle = container.querySelector<HTMLButtonElement>('[data-tool-id="particleEditor"]');
    expect(particle).not.toBeNull();
    expect(particle?.textContent).toContain("Particles");
    expect(particle?.getAttribute("aria-label")).toBe("Particle Editor");

    const iconEditor = container.querySelector<HTMLButtonElement>('[data-tool-id="iconEditor"]');
    expect(iconEditor?.getAttribute("aria-label")).toBeNull();
    expect(iconEditor?.textContent).toContain("Icon Editor");

    const tip = iconEditor?.closest(".tm-dock-tip");
    expect(tip).not.toBeNull();
    act(() => {
      tip?.dispatchEvent(new MouseEvent("mouseover", { bubbles: true, cancelable: true }));
    });
    expect(document.body.querySelector(".tm-app-tooltip-popup")?.textContent).toBe("Icon Editor");
  });
});
