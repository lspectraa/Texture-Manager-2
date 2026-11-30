import type { ReactNode } from "react";
import type { ToolAccent } from "../../../config/toolNavigation";
import { isMobileShell } from "../../../utils/platform";

type ToolPageProps = {
  accent: ToolAccent;
  wide?: boolean;
  className?: string;
  children: ReactNode;
};

export function ToolPage({ accent, wide = false, className, children }: ToolPageProps) {
  if (!isMobileShell()) {
    // PC: a transparent column of `.tm-sec` panels; the crescent header, emblem
    // watermark and Run sit in the shell around it (App.tsx, SPEC §5.3).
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

  return (
    <div
      className={`tm-tool-page tm-tool-page-accent-${accent}${wide ? " tm-tool-page-wide" : ""}${
        className ? ` ${className}` : ""
      }`}
    >
      {children}
    </div>
  );
}
