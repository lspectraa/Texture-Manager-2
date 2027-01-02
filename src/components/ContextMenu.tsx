import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type Ref,
} from "react";
import { ChevronLeft, ChevronRight, type LucideIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

export type ContextMenuItem = {
  key: string;
  label: string;
  icon?: LucideIcon;
  /** In place of `icon`: inner markup of a 24×24 SVG from the app's own art. */
  iconMarkup?: string;
  danger?: boolean;
  disabled?: boolean;
  separatorBefore?: boolean;
  onSelect?: () => void;
  /** Opens beside the item. It can not have a submenu of its own. */
  submenu?: ContextMenuItem[];
};

/** Where a menu opens, and how: a keyboard user starts on the first item. */
export type ContextMenuAnchor = {
  x: number;
  y: number;
  /** Where the menu ends instead when there is more room above than below `y`. */
  above?: number;
  byKeyboard: boolean;
  /** Gets the focus back when the menu closes. */
  opener: HTMLElement | null;
};

type ContextMenuProps = {
  /** Name of the menu for screen readers. */
  label: string;
  /** Shown above the items, for example the file that the menu is about. */
  title?: string;
  note?: string;
  items: ContextMenuItem[];
  anchor: ContextMenuAnchor;
  /** Show a submenu in place of the menu, for screens without room beside it. */
  drillIn?: boolean;
  onClose: () => void;
};

const EDGE_PAD = 8;
const BUTTON_GAP = 4;
/** Long enough to cross another item on the way to an open submenu. */
const HOVER_DELAY_MS = 200;

/** The context-menu key, and Shift+F10 for keyboards without one. */
export function isContextMenuKey(event: { key: string; shiftKey: boolean }): boolean {
  return event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey);
}

export function contextMenuAtPointer(event: ReactMouseEvent<HTMLElement>): ContextMenuAnchor {
  return {
    x: event.clientX,
    y: event.clientY,
    byKeyboard: false,
    opener: event.currentTarget,
  };
}

/** For a menu that is opened with a key: it starts inside the element, like a system menu. */
export function contextMenuAtElement(element: HTMLElement): ContextMenuAnchor {
  const rect = element.getBoundingClientRect();
  return {
    x: rect.left + Math.min(24, rect.width / 2),
    y: rect.top + Math.min(24, rect.height / 2),
    byKeyboard: true,
    opener: element,
  };
}

/** For a button that opens a menu: below it, or above it near the bottom of the window. */
export function contextMenuOfButton(event: ReactMouseEvent<HTMLElement>): ContextMenuAnchor {
  const rect = event.currentTarget.getBoundingClientRect();
  return {
    x: rect.left,
    y: rect.bottom + BUTTON_GAP,
    above: rect.top - BUTTON_GAP,
    // A click without a pointer comes from Enter or Space.
    byKeyboard: event.detail === 0,
    opener: event.currentTarget,
  };
}

function enabledItems(menu: HTMLElement): HTMLButtonElement[] {
  return [
    ...menu.querySelectorAll<HTMLButtonElement>('button[role="menuitem"]:not(:disabled)'),
  ].filter((item) => item.closest('[role="menu"]') === menu);
}

function focusItem(item: HTMLElement | undefined): void {
  item?.focus({ preventScroll: true });
  item?.scrollIntoView?.({ block: "nearest" });
}

/** Moves the focus by `step`. Without a focused item it starts at the nearest end. */
function moveFocus(menu: HTMLElement, step: 1 | -1): void {
  const items = enabledItems(menu);
  const current = items.indexOf(document.activeElement as HTMLButtonElement);
  const next = current < 0 && step < 0 ? items.length - 1 : current + step;
  focusItem(items[(next + items.length) % items.length]);
}

function focusByLetter(menu: HTMLElement, letter: string): void {
  const items = enabledItems(menu);
  const current = items.indexOf(document.activeElement as HTMLButtonElement);
  const wanted = letter.toLowerCase();
  focusItem(
    [...items.slice(current + 1), ...items.slice(0, current + 1)].find((item) =>
      item.textContent?.trim().toLowerCase().startsWith(wanted),
    ),
  );
}

/** Keeps a fixed box inside the window. */
function clampToWindow(
  menu: HTMLElement,
  { x, y, above }: Pick<ContextMenuAnchor, "x" | "y" | "above">,
): void {
  const { width, height } = menu.getBoundingClientRect();
  const fitsBelow = y + height + EDGE_PAD <= window.innerHeight;
  const moreAbove = above !== undefined && above > window.innerHeight - y;
  const top = !fitsBelow && moreAbove ? above - height : y;
  menu.style.left = `${Math.max(EDGE_PAD, Math.min(x, window.innerWidth - width - EDGE_PAD))}px`;
  menu.style.top = `${Math.max(EDGE_PAD, Math.min(top, window.innerHeight - height - EDGE_PAD))}px`;
}

/**
 * The app's right-click menu. While it is open it takes the menu keys from the whole window, as a
 * system menu does: arrows, Home, End and first letters move, Right or Enter opens a submenu,
 * Left or Escape closes it, and Escape closes the menu.
 */
export function ContextMenu({
  label,
  title,
  note,
  items,
  anchor,
  drillIn = false,
  onClose,
}: ContextMenuProps) {
  const { t } = useTranslation("common");
  const rootRef = useRef<HTMLDivElement>(null);
  const submenuRef = useRef<HTMLDivElement>(null);
  const hoverTimerRef = useRef<number | null>(null);
  const hoveredRef = useRef<HTMLElement | null>(null);
  const [openKey, setOpenKey] = useState<string | null>(null);
  /** What gets the focus after the next render: the submenu, or the item it belongs to. */
  const focusNextRef = useRef<"submenu" | { itemKey: string } | null>(null);
  const noteId = useId();
  const submenuId = useId();

  const openItem = items.find((item) => item.key === openKey && item.submenu) ?? null;
  const drilledIn = drillIn && openItem !== null;

  const clearHoverTimer = useCallback((): void => {
    if (hoverTimerRef.current !== null) {
      window.clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
  }, []);

  const close = useCallback(
    (restoreFocus: boolean): void => {
      clearHoverTimer();
      // Before the parent reacts, so that a dialog it opens can take the focus afterwards.
      if (restoreFocus && anchor.opener?.isConnected) {
        anchor.opener.focus({ preventScroll: true });
      }
      onClose();
    },
    [anchor.opener, clearHoverTimer, onClose],
  );

  const focusSubmenu = useCallback((): void => {
    const submenu = submenuRef.current ?? rootRef.current;
    if (submenu) {
      focusItem(enabledItems(submenu).find((item) => item.dataset.back === undefined));
    }
  }, []);

  const openSubmenu = useCallback(
    (itemKey: string, moveFocusInside: boolean): void => {
      clearHoverTimer();
      if (itemKey === openKey) {
        // Hovering has opened it already, so there is no render that could move the focus.
        if (moveFocusInside) {
          focusSubmenu();
        }
        return;
      }
      focusNextRef.current = moveFocusInside ? "submenu" : null;
      setOpenKey(itemKey);
    },
    [clearHoverTimer, focusSubmenu, openKey],
  );

  const closeSubmenu = useCallback((): void => {
    clearHoverTimer();
    if (openKey !== null) {
      focusNextRef.current = { itemKey: openKey };
      setOpenKey(null);
    }
  }, [clearHoverTimer, openKey]);

  useEffect(() => clearHoverTimer, [clearHoverTimer]);

  // The first focus. A pointer user gets no marked item, but the arrow keys work at once.
  useEffect(() => {
    const root = rootRef.current;
    if (!root) {
      return;
    }
    if (anchor.byKeyboard) {
      focusItem(enabledItems(root)[0]);
    } else {
      root.focus({ preventScroll: true });
    }
  }, [anchor]);

  useLayoutEffect(() => {
    if (rootRef.current) {
      clampToWindow(rootRef.current, anchor);
    }
  }, [anchor, drilledIn, items]);

  useLayoutEffect(() => {
    const submenu = submenuRef.current;
    const parent = submenu?.parentElement?.querySelector<HTMLElement>('[role="menuitem"]');
    if (!submenu || !parent) {
      return;
    }
    const item = parent.getBoundingClientRect();
    const { width } = submenu.getBoundingClientRect();
    const fitsRight = item.right + width + EDGE_PAD <= window.innerWidth;
    clampToWindow(submenu, {
      x: fitsRight ? item.right + 4 : item.left - width - 4,
      y: item.top - 7,
    });
  }, [openKey, items]);

  useEffect(() => {
    const wanted = focusNextRef.current;
    const root = rootRef.current;
    focusNextRef.current = null;
    if (!wanted || !root) {
      return;
    }
    if (wanted === "submenu") {
      focusSubmenu();
    } else {
      focusItem(enabledItems(root).find((item) => item.dataset.itemKey === wanted.itemKey));
    }
  }, [focusSubmenu, openKey]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      const root = rootRef.current;
      if (!root) {
        return;
      }
      const focused = document.activeElement as HTMLElement | null;
      const inSubmenu = drilledIn || (submenuRef.current?.contains(focused) ?? false);
      const menu = (!drilledIn && inSubmenu && submenuRef.current) || root;
      const focusedItem = root.contains(focused)
        ? items.find((item) => item.key === focused?.dataset.itemKey)
        : undefined;
      switch (event.key) {
        case "ArrowDown":
          moveFocus(menu, 1);
          break;
        case "ArrowUp":
          moveFocus(menu, -1);
          break;
        case "Home":
          focusItem(enabledItems(menu)[0]);
          break;
        case "End":
          focusItem(enabledItems(menu).pop());
          break;
        case "ArrowRight":
          if (!inSubmenu && focusedItem?.submenu) {
            openSubmenu(focusedItem.key, true);
          }
          break;
        case "ArrowLeft":
          if (inSubmenu) {
            closeSubmenu();
          }
          break;
        case "Escape":
          if (inSubmenu) {
            closeSubmenu();
          } else {
            close(true);
          }
          break;
        case "Tab":
          close(true);
          break;
        case "Enter":
        case " ":
          // The focused button reacts itself; anything behind the menu must not.
          if (root.contains(focused) && focused !== root) {
            return;
          }
          break;
        default:
          if (isContextMenuKey(event)) {
            break;
          }
          if (event.key.length !== 1 || event.ctrlKey || event.metaKey || event.altKey) {
            return;
          }
          focusByLetter(menu, event.key);
      }
      event.preventDefault();
      event.stopPropagation();
    };
    const onOutside = (event: Event): void => {
      if (!rootRef.current?.contains(event.target as Node)) {
        close(false);
      }
    };
    const onResize = (): void => close(false);
    window.addEventListener("keydown", onKeyDown, true);
    // A library card cancels its `pointerdown`, and then there is no `mousedown`.
    window.addEventListener("pointerdown", onOutside, true);
    window.addEventListener("mousedown", onOutside);
    window.addEventListener("wheel", onOutside, { passive: true });
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("pointerdown", onOutside, true);
      window.removeEventListener("mousedown", onOutside);
      window.removeEventListener("wheel", onOutside);
      window.removeEventListener("resize", onResize);
    };
  }, [close, closeSubmenu, drilledIn, items, openSubmenu]);

  const onItemClick = (event: ReactMouseEvent, item: ContextMenuItem): void => {
    if (item.submenu) {
      // A click without a pointer comes from Enter, Space or a screen reader.
      openSubmenu(item.key, event.detail === 0 || drillIn);
      return;
    }
    close(true);
    item.onSelect?.();
  };

  /**
   * Hovering marks an item, and after a moment opens its submenu or closes the open one. Only a
   * real movement counts: a menu that opens or scrolls under a resting mouse "enters" it too, and
   * would take the focus from someone who uses the keyboard.
   */
  const onItemPointerMove = (
    event: ReactPointerEvent<HTMLButtonElement>,
    item: ContextMenuItem,
    inSubmenu: boolean,
  ): void => {
    if (event.pointerType !== "mouse" || drillIn) {
      return;
    }
    const target = event.currentTarget;
    if (hoveredRef.current === target && document.activeElement === target) {
      return;
    }
    hoveredRef.current = target;
    clearHoverTimer();
    target.focus({ preventScroll: true });
    if (inSubmenu || (item.submenu ? openKey === item.key : openKey === null)) {
      return;
    }
    hoverTimerRef.current = window.setTimeout(() => {
      hoverTimerRef.current = null;
      focusNextRef.current = null;
      setOpenKey(item.submenu ? item.key : null);
    }, HOVER_DELAY_MS);
  };

  const renderItem = (item: ContextMenuItem, inSubmenu: boolean) => {
    const Icon = item.icon;
    const open = !drillIn && item.key === openKey && item.submenu !== undefined;
    return (
      <div key={item.key} role="none" className="tm-context-menu-row">
        {item.separatorBefore ? <div role="separator" className="tm-context-menu-separator" /> : null}
        <button
          type="button"
          role="menuitem"
          tabIndex={-1}
          className={`tm-pack-library-context-item${
            item.danger ? " tm-pack-library-context-item-danger" : ""
          }`}
          data-item-key={item.key}
          disabled={item.disabled}
          aria-haspopup={item.submenu ? "menu" : undefined}
          aria-expanded={item.submenu ? open : undefined}
          aria-controls={open ? submenuId : undefined}
          onClick={(event) => onItemClick(event, item)}
          onPointerMove={(event) => onItemPointerMove(event, item, inSubmenu)}
          onPointerLeave={() => {
            hoveredRef.current = null;
          }}
        >
          {item.iconMarkup ? (
            <svg
              className="tm-context-menu-art"
              viewBox="0 0 24 24"
              aria-hidden
              dangerouslySetInnerHTML={{ __html: item.iconMarkup }}
            />
          ) : Icon ? (
            <Icon size={14} aria-hidden />
          ) : null}
          <span>{item.label}</span>
          {item.submenu ? (
            <ChevronRight size={14} className="tm-context-menu-arrow" aria-hidden />
          ) : null}
        </button>
        {open
          ? renderMenu(submenuRef, { id: submenuId, label: item.label, items: item.submenu ?? [] })
          : null}
      </div>
    );
  };

  const renderMenu = (
    ref: Ref<HTMLDivElement>,
    menu: { id?: string; label: string; items: ContextMenuItem[]; style?: CSSProperties },
  ) => {
    const inSubmenu = menu.items !== items;
    return (
      <div
        ref={ref}
        id={menu.id}
        className="tm-pack-library-context-menu"
        role="menu"
        tabIndex={-1}
        aria-label={menu.label}
        aria-describedby={!inSubmenu && note ? noteId : undefined}
        style={menu.style}
        onContextMenu={(event) => event.preventDefault()}
        onPointerEnter={inSubmenu ? clearHoverTimer : undefined}
      >
        {!inSubmenu && (title || note) ? (
          <div role="none" className="tm-context-menu-head">
            {title ? <span className="tm-context-menu-title">{title}</span> : null}
            {note ? (
              <span id={noteId} className="tm-context-menu-note">
                {note}
              </span>
            ) : null}
          </div>
        ) : null}
        {drilledIn ? (
          <button
            type="button"
            role="menuitem"
            tabIndex={-1}
            data-back
            className="tm-pack-library-context-item tm-context-menu-back"
            aria-label={t("back")}
            onClick={closeSubmenu}
          >
            <ChevronLeft size={14} aria-hidden />
            <span>{menu.label}</span>
          </button>
        ) : null}
        {menu.items.map((item) => renderItem(item, inSubmenu))}
      </div>
    );
  };

  const shown = drilledIn && openItem ? openItem : null;
  return renderMenu(rootRef, {
    label: shown?.label ?? label,
    items: shown?.submenu ?? items,
    style: { left: anchor.x, top: anchor.y },
  });
}
