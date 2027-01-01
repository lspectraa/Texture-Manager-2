import { useEffect, useRef, useState, type ReactNode } from "react";

type PackContextMenuSurfaceProps = {
  label: string;
  x: number;
  y: number;
  /** Move the focus to the first item, and back to where it was when the menu closes. */
  takeFocus?: boolean;
  packId?: string;
  onClose: () => void;
  children: ReactNode;
};

/** Menu at the pointer, kept inside the window. Escape or a press outside closes it. */
export function PackContextMenuSurface({
  label,
  x,
  y,
  takeFocus = false,
  packId,
  onClose,
  children,
}: PackContextMenuSurfaceProps) {
  const menuRef = useRef<HTMLDivElement>(null);
  const [openedFrom] = useState(() => document.activeElement);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        onClose();
      }
    };
    const onPointerDown = (event: MouseEvent): void => {
      if (!menuRef.current?.contains(event.target as Node)) {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("mousedown", onPointerDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("mousedown", onPointerDown);
    };
  }, [onClose]);

  useEffect(() => {
    const el = menuRef.current;
    if (!el) {
      return;
    }
    const rect = el.getBoundingClientRect();
    const pad = 8;
    let nextX = x;
    let nextY = y;
    if (nextX + rect.width > window.innerWidth - pad) {
      nextX = Math.max(pad, window.innerWidth - rect.width - pad);
    }
    if (nextY + rect.height > window.innerHeight - pad) {
      nextY = Math.max(pad, window.innerHeight - rect.height - pad);
    }
    el.style.left = `${nextX}px`;
    el.style.top = `${nextY}px`;
  }, [x, y]);

  useEffect(() => {
    if (!takeFocus) {
      return;
    }
    menuRef.current?.querySelector("button")?.focus({ preventScroll: true });
    return () => {
      // Only when nothing else took the focus in the meantime.
      if (document.activeElement === document.body && openedFrom instanceof HTMLElement) {
        openedFrom.focus({ preventScroll: true });
      }
    };
  }, [openedFrom, takeFocus]);

  return (
    <div
      ref={menuRef}
      className="tm-pack-library-context-menu"
      role="menu"
      aria-label={label}
      style={{ left: x, top: y }}
      data-pack-id={packId}
    >
      {children}
    </div>
  );
}
