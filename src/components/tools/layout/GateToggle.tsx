import type { ReactNode } from "react";

type GateToggleProps = {
  label: ReactNode;
  checked: boolean;
  disabled?: boolean;
  className?: string;
  title?: string;
  onChange: (checked: boolean) => void;
};

/** Toggle B — gate (SPEC §6, PC shell). Native checkbox with the gate track. */
export function GateToggle({ label, checked, disabled = false, className, title, onChange }: GateToggleProps) {
  return (
    <label className={`tm-tog${className ? ` ${className}` : ""}`} title={title}>
      <input
        type="checkbox"
        role="switch"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.currentTarget.checked)}
      />
      <span className="tm-tog-ui" aria-hidden="true" />
      <span className="tm-tog-lab">{label}</span>
    </label>
  );
}
