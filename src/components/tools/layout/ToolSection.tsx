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
  /** PC only: draw the corner/tick ornaments (mock `.sec` vs plain workspace panels). */
  ornaments?: boolean;
  children: ReactNode;
};

export function ToolSection({
  title,
  subtitle,
  icon: SectionIcon,
  columns = 1,
  className,
  ornaments = true,
  children,
}: ToolSectionProps) {
  if (!isMobileShell()) {
    // PC: Path ornamented panel (`.sec` + header band), SPEC §5.3 / §6.
    return (
      <section
        className={`tm-sec tm-tool-sec${ornaments ? "" : " is-plain"}${className ? ` ${className}` : ""}`}
      >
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

  return (
    <section className={`tm-tool-section${className ? ` ${className}` : ""}`}>
      <header className="tm-tool-section-head">
        {SectionIcon ? (
          <span className="tm-tool-section-icon" aria-hidden>
            <SectionIcon size={16} strokeWidth={1.85} />
          </span>
        ) : null}
        <div>
          <h3 className="tm-tool-section-title">{title}</h3>
          {subtitle ? <p className="tm-tool-section-subtitle">{subtitle}</p> : null}
        </div>
      </header>
      <div className={`tm-tool-section-body tm-tool-section-cols-${columns}`}>{children}</div>
    </section>
  );
}
