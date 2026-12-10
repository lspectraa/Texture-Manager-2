/**
 * @vitest-environment jsdom
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { initAppI18n } from "../i18n";
import { OverlayPortal } from "./OverlayPortal";
import { IconEditorToolPanel } from "./tools/IconEditorToolPanel";

vi.mock("../services/tauriOperations", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../services/tauriOperations")>()),
  isTauriRuntime: () => false,
}));

let root: Root | null = null;
let host: HTMLElement | null = null;

/** Mimics the PC shell: tool panels render inside `.tm-view-tool`, a sibling of the dock. */
function mountInToolView(element: React.ReactElement): HTMLElement {
  host = document.createElement("section");
  host.className = "tm-view-tool";
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => {
    root?.render(element);
  });
  return host;
}

beforeAll(async () => {
  await initAppI18n("en");
  // jsdom has no ResizeObserver; the Icon Editor only uses it for layout measurement.
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  root = null;
  host?.remove();
  host = null;
  document.body.innerHTML = "";
});

describe("OverlayPortal", () => {
  it("renders overlays at document.body, outside the tool view", () => {
    const view = mountInToolView(
      <OverlayPortal>
        <div role="dialog" aria-modal="true" data-testid="dialog" />
      </OverlayPortal>,
    );
    const dialog = document.querySelector('[data-testid="dialog"]');
    expect(dialog?.parentElement).toBe(document.body);
    expect(view.contains(dialog)).toBe(false);
  });

  it("keeps inline overlays in place (Android shell)", () => {
    const view = mountInToolView(
      <OverlayPortal inline>
        <div role="dialog" aria-modal="true" data-testid="dialog" />
      </OverlayPortal>,
    );
    expect(view.querySelector('[data-testid="dialog"]')).not.toBeNull();
  });
});

describe("Icon Editor dialogs on the PC shell (Nov27-T1)", () => {
  it("renders the error dialog outside the tool view so the dock cannot cover it", async () => {
    const view = mountInToolView(<IconEditorToolPanel />);
    const open = view.querySelector<HTMLButtonElement>('button[aria-label="Open sheet"]');
    expect(open).not.toBeNull();
    await act(async () => {
      open?.click();
    });
    const errorLink = view.querySelector<HTMLButtonElement>(".tm-icon-editor-error-link");
    expect(errorLink).not.toBeNull();
    await act(async () => {
      errorLink?.click();
    });

    const backdrop = document.querySelector(".tm-icon-editor-error-dialog-backdrop");
    expect(backdrop).not.toBeNull();
    expect(backdrop?.querySelector('[role="dialog"][aria-modal="true"]')).not.toBeNull();
    expect(view.contains(backdrop)).toBe(false);
    expect(backdrop?.parentElement).toBe(document.body);
  });
});
