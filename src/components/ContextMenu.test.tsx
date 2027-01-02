/**
 * @vitest-environment jsdom
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { act, StrictMode, useState, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { initAppI18n } from "../i18n";
import {
  ContextMenu,
  contextMenuAtElement,
  contextMenuOfButton,
  isContextMenuKey,
  type ContextMenuAnchor,
  type ContextMenuItem,
} from "./ContextMenu";

let root: Root | null = null;
let container: HTMLDivElement | null = null;
let chosen: string[] = [];
let closed = 0;

const item = (label: string, extra: Partial<ContextMenuItem> = {}): ContextMenuItem => ({
  key: label,
  label,
  onSelect: () => chosen.push(label),
  ...extra,
});

const ITEMS: ContextMenuItem[] = [
  item("Browse"),
  item("Broken", { disabled: true }),
  item("Send to", { onSelect: undefined, submenu: [item("Glow"), item("Merger"), item("Mass")] }),
  item("Delete", { danger: true }),
];

/** A button that opens the menu, like a pack card. */
function Harness({
  byKeyboard,
  drillIn,
  ofButton = false,
}: {
  byKeyboard: boolean;
  drillIn: boolean;
  ofButton?: boolean;
}): ReactElement {
  const [anchor, setAnchor] = useState<ContextMenuAnchor | null>(null);
  return (
    <>
      <button
        type="button"
        id="opener"
        onClick={(event) =>
          setAnchor({
            ...(ofButton ? contextMenuOfButton(event) : contextMenuAtElement(event.currentTarget)),
            byKeyboard,
          })
        }
      >
        Open
      </button>
      <input id="behind" />
      {anchor ? (
        <ContextMenu
          label="Pack actions"
          note="About this pack"
          items={ITEMS}
          anchor={anchor}
          drillIn={drillIn}
          onClose={() => {
            closed += 1;
            setAnchor(null);
          }}
        />
      ) : null}
    </>
  );
}

async function open({ byKeyboard = true, drillIn = false } = {}): Promise<void> {
  await act(async () => {
    root?.render(
      <StrictMode>
        <Harness byKeyboard={byKeyboard} drillIn={drillIn} />
      </StrictMode>,
    );
  });
  await act(async () => {
    document.querySelector<HTMLElement>("#opener")?.click();
  });
}

function menus(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>('[role="menu"]')];
}

function menuItem(label: string): HTMLButtonElement {
  const found = [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find(
    (node) => node.textContent === label,
  );
  if (!found) {
    throw new Error(`missing item: ${label}`);
  }
  return found;
}

const focused = (): string | null => document.activeElement?.textContent ?? null;

/** Sends a key to the focused element, and a click for Enter and Space as a browser does. */
async function press(key: string, init: KeyboardEventInit = {}): Promise<KeyboardEvent> {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });
  await act(async () => {
    const target = document.activeElement ?? document.body;
    const goOn = target.dispatchEvent(event);
    if (goOn && (key === "Enter" || key === " ") && target instanceof HTMLButtonElement) {
      target.click();
    }
  });
  return event;
}

async function hover(label: string, waitMs: number): Promise<void> {
  await act(async () => {
    const event = new MouseEvent("pointermove", { bubbles: true });
    Object.defineProperty(event, "pointerType", { value: "mouse" });
    menuItem(label).dispatchEvent(event);
    vi.advanceTimersByTime(waitMs);
  });
}

beforeEach(async () => {
  await initAppI18n("en");
  chosen = [];
  closed = 0;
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

describe("ContextMenu", () => {
  it("starts on the first item for the keyboard and wraps past disabled ones", async () => {
    await open();
    expect(focused()).toBe("Browse");
    await press("ArrowDown");
    expect(focused()).toBe("Send to");
    await press("End");
    expect(focused()).toBe("Delete");
    await press("ArrowDown");
    expect(focused()).toBe("Browse");
    await press("ArrowUp");
    expect(focused()).toBe("Delete");
    await press("Home");
    expect(focused()).toBe("Browse");
    await press("s");
    expect(focused()).toBe("Send to");
  });

  it("marks no item for the pointer, but the arrow keys work at once", async () => {
    await open({ byKeyboard: false });
    expect(document.activeElement).toBe(menus()[0]);
    await press("ArrowUp");
    expect(focused()).toBe("Delete");
  });

  it("names the menu, its note and the submenu for screen readers", async () => {
    await open();
    const [menu] = menus();
    expect(menu.getAttribute("aria-label")).toBe("Pack actions");
    const note = document.getElementById(menu.getAttribute("aria-describedby") ?? "");
    expect(note?.textContent).toBe("About this pack");

    const parent = menuItem("Send to");
    expect(parent.getAttribute("aria-haspopup")).toBe("menu");
    expect(parent.getAttribute("aria-expanded")).toBe("false");
    expect(menuItem("Browse").hasAttribute("aria-haspopup")).toBe(false);
    await press("ArrowDown");
    await press("ArrowRight");
    expect(parent.getAttribute("aria-expanded")).toBe("true");
    const submenu = menus()[1];
    expect(submenu.id).toBe(parent.getAttribute("aria-controls"));
    expect(submenu.getAttribute("aria-label")).toBe("Send to");
  });

  it("opens and closes the submenu with the keyboard", async () => {
    await open();
    await press("ArrowRight");
    expect(menus()).toHaveLength(1);
    await press("ArrowDown");
    for (const [openKey, closeKey] of [
      ["ArrowRight", "ArrowLeft"],
      ["Enter", "Escape"],
      [" ", "ArrowLeft"],
    ]) {
      await press(openKey);
      expect(focused()).toBe("Glow");
      // The arrows stay in the submenu.
      await press("ArrowUp");
      expect(focused()).toBe("Mass");
      await press(closeKey);
      expect(menus()).toHaveLength(1);
      expect(focused()).toBe("Send to");
    }
    expect(closed).toBe(0);
  });

  it("runs the chosen item and gives the focus back", async () => {
    await open();
    await press("ArrowDown");
    await press("Enter");
    await press("m");
    expect(focused()).toBe("Merger");
    await press("Enter");
    expect(chosen).toEqual(["Merger"]);
    expect(menus()).toHaveLength(0);
    expect(document.activeElement?.id).toBe("opener");
  });

  it("closes on Escape and Tab with the focus back where it was", async () => {
    for (const key of ["Escape", "Tab"]) {
      await open();
      const event = await press(key);
      expect(menus()).toHaveLength(0);
      expect(document.activeElement?.id).toBe("opener");
      expect(event.defaultPrevented).toBe(true);
    }
    expect(chosen).toEqual([]);
  });

  it("keeps its keys from the page behind it", async () => {
    await open();
    const seen: string[] = [];
    const listener = (event: KeyboardEvent): void => {
      seen.push(event.key);
    };
    document.addEventListener("keydown", listener);
    await press("ArrowDown");
    await press("Escape");
    expect(seen).toEqual([]);
    await press("Escape");
    expect(seen).toEqual(["Escape"]);
    document.removeEventListener("keydown", listener);
  });

  it("closes on a press outside and leaves the focus there", async () => {
    // A pack card cancels `pointerdown`, so there is no `mousedown` after it.
    for (const type of ["pointerdown", "mousedown"]) {
      closed = 0;
      await open({ byKeyboard: false });
      const behind = document.querySelector<HTMLInputElement>("#behind")!;
      await act(async () => {
        menuItem("Browse").dispatchEvent(new MouseEvent(type, { bubbles: true }));
      });
      expect(closed).toBe(0);
      await act(async () => {
        behind.focus();
        behind.dispatchEvent(new MouseEvent(type, { bubbles: true }));
      });
      expect(closed).toBe(1);
      expect(document.activeElement).toBe(behind);
    }
  });

  it("opens the submenu when the mouse rests on its item, and closes it on another one", async () => {
    vi.useFakeTimers();
    await open({ byKeyboard: false });
    await hover("Send to", 100);
    expect(menus()).toHaveLength(1);
    await hover("Send to", 300);
    expect(menus()).toHaveLength(2);
    // Crossing another item on the way to the submenu does not close it.
    await hover("Delete", 100);
    await hover("Glow", 300);
    expect(menus()).toHaveLength(2);
    await hover("Delete", 300);
    expect(menus()).toHaveLength(1);
  });

  it("moves into a submenu that hovering has already opened", async () => {
    vi.useFakeTimers();
    await open({ byKeyboard: false });
    for (const key of ["ArrowRight", "Enter", " "]) {
      // From another item, as the mouse has to leave an item before it opens the submenu again.
      await hover("Delete", 0);
      await hover("Send to", 300);
      expect(menus()).toHaveLength(2);
      expect(focused()).toBe("Send to");
      await press(key);
      expect(focused(), `after "${key}"`).toBe("Glow");
      await press("ArrowDown");
      expect(focused()).toBe("Merger");
      await press("ArrowLeft");
      expect(menus()).toHaveLength(1);
      expect(focused()).toBe("Send to");
    }
    expect(chosen).toEqual([]);
  });

  it("shows the submenu in place of the menu on a phone", async () => {
    await open({ byKeyboard: false, drillIn: true });
    await act(async () => {
      menuItem("Send to").click();
    });
    expect(menus()).toHaveLength(1);
    expect(menus()[0].getAttribute("aria-label")).toBe("Send to");
    const labels = (): (string | null)[] =>
      [...document.querySelectorAll('[role="menuitem"]')].map((node) => node.textContent);
    expect(labels()).toEqual(["Send to", "Glow", "Merger", "Mass"]);
    expect(menuItem("Send to").getAttribute("aria-label")).toBe("Back");

    await act(async () => {
      menuItem("Send to").click();
    });
    expect(labels()).toEqual(["Browse", "Broken", "Send to", "Delete"]);
    await act(async () => {
      menuItem("Send to").click();
    });
    await act(async () => {
      menuItem("Mass").click();
    });
    expect(chosen).toEqual(["Mass"]);
    expect(closed).toBe(1);
  });

  it("opens above its button when there is no room below, so the button stays visible", async () => {
    const button = new DOMRect(40, window.innerHeight - 60, 120, 30);
    const menu = new DOMRect(0, 0, 200, 300);
    const rects = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockImplementation(function (this: HTMLElement) {
        return this.getAttribute("role") === "menu" ? menu : button;
      });
    try {
      await act(async () => {
        root?.render(<Harness byKeyboard={false} drillIn={false} ofButton />);
      });
      await act(async () => {
        document.querySelector<HTMLElement>("#opener")?.click();
      });
      expect(menus()[0].style.left).toBe("40px");
      expect(menus()[0].style.top).toBe(`${window.innerHeight - 60 - 4 - 300}px`);
    } finally {
      rects.mockRestore();
    }
  });

  it("knows the keys that open a context menu", () => {
    expect(isContextMenuKey({ key: "ContextMenu", shiftKey: false })).toBe(true);
    expect(isContextMenuKey({ key: "F10", shiftKey: true })).toBe(true);
    expect(isContextMenuKey({ key: "F10", shiftKey: false })).toBe(false);
  });
});
