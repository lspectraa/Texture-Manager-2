import type { ReactNode } from "react";
import { isMobileShell } from "../../../utils/platform";

type ToolFieldProps = {
  label: string;
  hint?: ReactNode;
  htmlFor?: string;
  compact?: boolean;
  className?: string;
  children: ReactNode;
};

export function ToolField({
  label,
  hint,
  htmlFor,
  compact = false,
  className,
  children,
}: ToolFieldProps) {
  if (!isMobileShell()) {
    // PC `.fld`: mono label above, control, helper below (SPEC §4.4 8px rhythm).
    return (
      <label className={`tm-fld${className ? ` ${className}` : ""}`} htmlFor={htmlFor}>
        <span className="tm-fld-lab">{label}</span>
        {children}
        {hint ? <span className="tm-fld-hint">{hint}</span> : null}
      </label>
    );
  }

  return (
    <label
      className={`tm-tool-field${compact ? " tm-tool-field-compact" : ""}${
        className ? ` ${className}` : ""
      }`}
      htmlFor={htmlFor}
    >
      <span className="tm-tool-field-label">
        {label}
        {hint ? <span className="tm-tool-field-hint">{hint}</span> : null}
      </span>
      {children}
    </label>
  );
}
