import type { ReactNode } from "react";

export type ToolActionBarProps = {
  children: ReactNode;
  className?: string;
};

/**
 * Primary tool actions (Install, Create pack, pack details) in the page flow,
 * left-aligned, with no band or plate behind them (SPEC §5.3 / §5.5).
 * Design token / class name: `tm-tool-action-bar`.
 */
export function ToolActionBar({ children, className = "" }: ToolActionBarProps) {
  return (
    <div className={`tm-tool-action-bar tm-pc-actions${className ? ` ${className}` : ""}`}>
      {children}
    </div>
  );
}
