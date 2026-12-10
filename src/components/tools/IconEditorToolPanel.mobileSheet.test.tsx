/**
 * @vitest-environment jsdom
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useMobileShellHistory } from "../../hooks/useMobileShellHistory";
import { ICON_EDITOR_RENAME_TARGET_PLIST_EXISTS } from "../../services/tauriIconEditor";
import { initAppI18n } from "../../i18n";
import { resetMobileHistoryForTests } from "../../utils/mobileHistory";
import { IconEditorToolPanel } from "./IconEditorToolPanel";

const mocks = vi.hoisted(() => ({
  pickUserFile: vi.fn(),
  getIconEditorSheetInfo: vi.fn(),
  extractIconEditorFrames: vi.fn(),
  renameIconEditorSheet: vi.fn(),
  swapRenameIconEditorSheet: vi.fn(),
}));

vi.mock("html2canvas", () => ({ default: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async () => () => undefined),
}));
vi.mock("../../services/tauriPicker", () => ({
  pickUserFile: (...args: unknown[]) => mocks.pickUserFile(...args),
  pickUserSaveFile: vi.fn(),
  finalizeUserSave: vi.fn(),
}));
vi.mock("../../services/tauriIconEditor", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../services/tauriIconEditor")>();
  return {
    ...actual,
    getIconEditorSheetInfo: (...args: unknown[]) => mocks.getIconEditorSheetInfo(...args),
    extractIconEditorFrames: (...args: unknown[]) => mocks.extractIconEditorFrames(...args),
    renameIconEditorSheet: (...args: unknown[]) => mocks.renameIconEditorSheet(...args),
    swapRenameIconEditorSheet: (...args: unknown[]) => mocks.swapRenameIconEditorSheet(...args),
  };
});

class ResizeObserverStub {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

let root: Root | null = null;
let container: HTMLDivElement | null = null;

function buttonByName(name: string): HTMLButtonElement {
  const button = [...document.querySelectorAll("button")].find((candidate) => {
    const label = `${candidate.getAttribute("aria-label") ?? ""} ${candidate.textContent ?? ""}`;
    return label.includes(name);
  });
  if (!(button instanceof HTMLButtonElement)) {
    throw new Error(`missing button: ${name}`);
  }
  return button;
}

async function clickButton(name: string): Promise<void> {
  const button = buttonByName(name);
  await act(async () => {
    button.click();
  });
}

async function goBack(): Promise<void> {
  await act(async () => {
    window.history.back();
    await new Promise((resolve) => setTimeout(resolve, 0));
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function rewindHistory(): Promise<void> {
  resetMobileHistoryForTests();
  for (let step = 0; step < 40; step += 1) {
    const marker = { rewind: step };
    window.history.replaceState(marker, "");
    window.history.back();
    await new Promise((resolve) => setTimeout(resolve, 0));
    await new Promise((resolve) => setTimeout(resolve, 0));
    const state = window.history.state as { rewind?: number } | null;
    if (state?.rewind === step) {
      window.history.replaceState(null, "", "/?shell=mobile");
      resetMobileHistoryForTests();
      return;
    }
  }
  throw new Error("history did not rewind");
}

function historyToken(): string | null {
  const state = window.history.state as { tm?: string } | null;
  return state?.tm ?? null;
}

function IconEditorHarness(): ReactElement {
  const nav = useMobileShellHistory(true);
  return (
    <div>
      <button type="button" onClick={() => nav.navigate("iconEditor")}>
        Open tool
      </button>
      <div data-tool={nav.selectedTool} />
      {nav.selectedTool === "iconEditor" ? <IconEditorToolPanel /> : null}
    </div>
  );
}

async function renderPanel(): Promise<void> {
  await initAppI18n("en");
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root?.render((<IconEditorToolPanel />) as ReactElement);
  });
}

beforeEach(async () => {
  vi.stubGlobal("ResizeObserver", ResizeObserverStub);
  await rewindHistory();
  window.history.replaceState({ tm: "tool" }, "", "/?shell=mobile");
  document.body.replaceChildren();
  mocks.pickUserFile.mockReset();
  mocks.getIconEditorSheetInfo.mockReset();
  mocks.extractIconEditorFrames.mockReset();
  mocks.renameIconEditorSheet.mockReset();
  mocks.swapRenameIconEditorSheet.mockReset();
  delete (window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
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

describe("Icon Editor mobile export sheet", () => {
  it("keeps unsaved rename text when Android Back closes only the export sheet", async () => {
    await renderPanel();
    await clickButton("Export");

    const rename = document.querySelector(".tm-icon-editor-export-sheet input");
    expect(rename).toBeInstanceOf(HTMLInputElement);
    await act(async () => {
      const input = rename as HTMLInputElement;
      const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      setValue?.call(input, "unsaved-icon");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });

    await goBack();

    expect(document.querySelector(".tm-icon-editor")).not.toBeNull();
    const exportSheet = document.querySelector(".tm-icon-editor-export-sheet");
    expect(exportSheet?.classList.contains("is-open")).toBe(false);
    expect(exportSheet?.getAttribute("aria-hidden")).toBe("true");

    await clickButton("Export");
    const reopened = document.querySelector(".tm-icon-editor-export-sheet input");
    expect(reopened).toBeInstanceOf(HTMLInputElement);
    expect((reopened as HTMLInputElement).value).toBe("unsaved-icon");
  });

  it("closes a frames sheet on Back and leaves the editor mounted", async () => {
    await renderPanel();
    await clickButton("Frames");
    expect(document.querySelector(".tm-icon-editor")?.getAttribute("data-frames-open")).toBe("true");

    await goBack();

    expect(document.querySelector(".tm-icon-editor")).not.toBeNull();
    expect(document.querySelector(".tm-icon-editor")?.hasAttribute("data-frames-open")).toBe(false);
    expect(document.querySelector(".tm-icon-editor-export-sheet")).toBeNull();
  });

  it("shows a load error inside the open export sheet", async () => {
    await renderPanel();
    await clickButton("Export");
    await clickButton("Open sheet");

    const sheetBody = document.querySelector(".tm-icon-editor-export-sheet .tm-m-sheet-body");
    expect(sheetBody?.textContent).toContain("Icon editor is available only in Tauri runtime.");
    expect(document.querySelector(".tm-icon-editor-export-sheet")?.getAttribute("aria-hidden")).not.toBe(
      "true",
    );
  });

  it("keeps the rename-conflict dialog usable above the open export sheet", async () => {
    (window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = {};
    mocks.pickUserFile.mockResolvedValue("/game/icons.plist");
    mocks.getIconEditorSheetInfo.mockResolvedValue({
      plistPath: "/game/icons.plist",
      atlasPath: "/game/icons.png",
      atlasSize: { width: 8, height: 8 },
      frames: [],
    });
    mocks.extractIconEditorFrames.mockResolvedValue([]);
    mocks.renameIconEditorSheet.mockRejectedValue(new Error(ICON_EDITOR_RENAME_TARGET_PLIST_EXISTS));
    mocks.swapRenameIconEditorSheet.mockResolvedValue({
      plistPath: "/game/taken.plist",
      atlasPath: "/game/taken.png",
    });

    await renderPanel();
    await clickButton("Export");
    await clickButton("Open sheet");

    const rename = document.querySelector(".tm-icon-editor-export-sheet input");
    expect(rename).toBeInstanceOf(HTMLInputElement);
    await act(async () => {
      const input = rename as HTMLInputElement;
      const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      setValue?.call(input, "taken");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await clickButton("Rename sheet");

    const dialog = document.querySelector(".tm-icon-editor-confirm-dialog");
    expect(dialog).not.toBeNull();
    expect(dialog?.closest(".tm-m-sheet")).toBeNull();
    expect(dialog?.textContent).toContain("Name already in use");

    await clickButton("Swap Names");
    expect(mocks.swapRenameIconEditorSheet).toHaveBeenCalledWith("/game/icons.plist", "taken");
    expect(document.querySelector(".tm-icon-editor-export-sheet.is-open, .tm-icon-editor-export-sheet")).not.toBeNull();
    expect(document.querySelector(".tm-icon-editor-export-sheet")?.getAttribute("aria-hidden")).not.toBe(
      "true",
    );
  });

  it("puts Hide glow and Hide border in the export sheet, not an overflow menu", async () => {
    await renderPanel();
    await clickButton("Export");

    const body = document.querySelector(".tm-icon-editor-export-sheet .tm-m-sheet-body");
    expect(body).not.toBeNull();
    const checks = [...(body?.querySelectorAll("label.tm-icon-editor-sheet-check") ?? [])];
    expect(checks.map((label) => label.textContent?.trim())).toEqual(["Hide glow", "Hide border"]);
    expect(document.querySelector(".tm-icon-editor-overflow-menu")).toBeNull();

    const glow = checks[0]?.querySelector("input");
    expect(glow).toBeInstanceOf(HTMLInputElement);
    expect((glow as HTMLInputElement).checked).toBe(false);
    await act(async () => {
      (glow as HTMLInputElement).click();
    });
    expect((glow as HTMLInputElement).checked).toBe(true);
  });

  it("returns to the root entry on the second back instead of a buried tool entry", async () => {
    resetMobileHistoryForTests();
    window.history.replaceState(null, "", "/?shell=mobile");
    await initAppI18n("en");
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root?.render((<IconEditorHarness />) as ReactElement);
    });

    await clickButton("Open tool");
    expect(historyToken()).toBe("tool");
    await clickButton("Export");
    expect(historyToken()).toBe("icon-sheet");
    expect(document.querySelector(".tm-icon-editor-export-sheet")?.getAttribute("aria-hidden")).toBe(
      "false",
    );

    await goBack();
    expect(document.querySelector("[data-tool]")?.getAttribute("data-tool")).toBe("iconEditor");
    expect(document.querySelector(".tm-icon-editor-export-sheet")?.getAttribute("aria-hidden")).toBe(
      "true",
    );
    expect(historyToken()).toBe("tool");
    const lengthAfterSheetClose = window.history.length;

    await goBack();
    expect(document.querySelector("[data-tool]")?.getAttribute("data-tool")).toBe("home");
    expect(historyToken()).toBeNull();
    expect(window.history.length).toBe(lengthAfterSheetClose);

    await goBack();
    expect(historyToken()).toBeNull();
    expect(document.querySelector("[data-tool]")?.getAttribute("data-tool")).toBe("home");
  });
});
