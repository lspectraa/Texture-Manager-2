import { createContext, useContext, type ReactNode } from "react";
import { createPortal } from "react-dom";

/**
 * PC report rail slot above the report console. Tools whose mock puts a panel in
 * the right column (Glow Maker's Preview) portal it here; the shell owns the rail.
 */
export const ToolRailSlotContext = createContext<HTMLElement | null>(null);

export function ToolRailPortal({ children }: { children: ReactNode }) {
  const slot = useContext(ToolRailSlotContext);
  return slot ? createPortal(children, slot) : null;
}
