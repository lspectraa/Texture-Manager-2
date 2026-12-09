/**
 * @vitest-environment jsdom
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { initAppI18n } from "../../i18n";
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
