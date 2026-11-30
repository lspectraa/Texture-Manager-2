import type { ReactNode } from "react";
import type { ToolAccent } from "../../../config/toolNavigation";

type ToolPageProps = {
  accent: ToolAccent;
  wide?: boolean;
  className?: string;
  children: ReactNode;
};

/**
 * A transparent column of `.tm-sec` panels. The tool header, emblem watermark and
 * Run sit in the shell around it (App.tsx: PC SPEC §5.3, Android SPEC §5.5).
 */
export function ToolPage({ accent, wide = false, className, children }: ToolPageProps) {
  return (
    <div
      className={`tm-pc-page tm-pc-page--${accent}${wide ? " is-wide" : ""}${
        className ? ` ${className}` : ""
      }`}
    >
      {children}
    </div>
  );
}
