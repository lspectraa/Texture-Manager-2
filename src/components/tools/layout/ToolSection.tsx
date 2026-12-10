import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { isMobileShell } from "../../../utils/platform";
import { SectionOrnaments } from "../chrome/SectionOrnaments";

type ToolSectionProps = {
  title: string;
  subtitle?: string;
  icon?: LucideIcon;
  columns?: 1 | 2;
  className?: string;
  /**
   * Android only: render as a `details.sec` that starts open or closed (mock summary row
   * with kicker, `hint` and chevron). PC sections are always static.
   */
  collapsible?: "open" | "closed";
  /** Short summary text beside the kicker on collapsible Android sections (e.g. "MyPack → glow"). */
  hint?: string;
  /** Draw the corner/tick ornaments (mock `.sec` vs plain workspace panels). */
  ornaments?: boolean;
  /** Rendered before the header so a resize handle can sit on the section edge. */
  leading?: ReactNode;
  /** Marks the section as a draggable right-side panel. */
  resizable?: boolean;
  children: ReactNode;
};

export function ToolSection({
  title,
  subtitle,
  icon: _icon,
  columns = 1,
  className,
  ornaments = true,
  collapsible,
  hint,
  leading,
  resizable = false,
  children,
}: ToolSectionProps) {
  const resizeClass = resizable ? " tm-resizable-panel" : "";
  const resizeProps = resizable ? ({ "data-resize-panel": "" } as const) : {};
  if (collapsible && isMobileShell()) {
    return (
      <details
        className={`tm-sec tm-tool-sec is-collapsible${resizeClass}${className ? ` ${className}` : ""}`}
        open={collapsible === "open"}
        {...resizeProps}
      >
        {leading}
        <summary className="tm-sec-h tm-sec-sum">
          {/* Inside the summary so the frame still draws while the section is closed. */}
          {ornaments ? <SectionOrnaments /> : null}
          <h3>{title}</h3>
          {hint ? <p className="tm-sec-sum-hint">{hint}</p> : null}
          <svg className="tm-sec-chev" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M6 9l6 6 6-6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </summary>
        <div className={`tm-sec-grid${columns === 2 ? " cols-2" : ""} tm-tool-sec-body`}>{children}</div>
      </details>
    );
  }
  // Path ornamented panel (`.sec` + header band), SPEC §5.3 / §5.5 / §6. Android
  // keeps every section open, so I/O is always visible on the simple tools.
  return (
    <section
      className={`tm-sec tm-tool-sec${ornaments ? "" : " is-plain"}${resizeClass}${className ? ` ${className}` : ""}`}
      {...resizeProps}
    >
      {leading}
      {ornaments ? <SectionOrnaments /> : null}
      <header className="tm-sec-h">
        <h3>{title}</h3>
        {subtitle ? <p>{subtitle}</p> : null}
      </header>
      <div className={`tm-sec-grid${columns === 2 ? " cols-2" : ""} tm-tool-sec-body`}>
        {children}
      </div>
    </section>
  );
}
