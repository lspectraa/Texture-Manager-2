import type { ReactNode } from "react";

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
  // `.fld`: mono label above, control, helper below (SPEC §4.4 8px rhythm).
  return (
    <label
      className={`tm-fld${compact ? " is-compact" : ""}${className ? ` ${className}` : ""}`}
      htmlFor={htmlFor}
    >
      <span className="tm-fld-lab">{label}</span>
      {children}
      {hint ? <span className="tm-fld-hint">{hint}</span> : null}
    </label>
  );
}
