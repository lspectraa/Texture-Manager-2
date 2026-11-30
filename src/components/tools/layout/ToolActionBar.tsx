import type { ReactNode } from "react";
import { isMobileShell } from "../../../utils/platform";

export type ToolActionBarProps = {
  children: ReactNode;
  className?: string;
};

/**
 * Primary tool actions (Run operation, pack metadata, etc.).
 * Mobile: glass frost on each action button — no full-width glass plate.
 * Design token / class name: `tm-tool-action-bar`.
 */
export function ToolActionBar({ children, className = "" }: ToolActionBarProps) {
  const mobileShell = isMobileShell();
  if (!mobileShell) {
    // PC (SPEC §5.3): actions sit in the page flow, left-aligned, no band or plate.
    return (
      <div className={`tm-tool-action-bar tm-pc-actions${className ? ` ${className}` : ""}`}>
        {children}
      </div>
    );
  }
  return (
    <div
      className={`tm-tool-action-bar${className ? ` ${className}` : ""}`}
    >
      {children}
    </div>
  );
}
