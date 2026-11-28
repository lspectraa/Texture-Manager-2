import { isMobileShell } from "../../../utils/platform";
import { ToolField } from "./ToolField";

type ToolTextFieldProps = {
  label: string;
  hint?: string;
  className?: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
};

export function ToolTextField({
  label,
  hint,
  className,
  value,
  onChange,
  placeholder,
}: ToolTextFieldProps) {
  if (!isMobileShell()) {
    return (
      <ToolField label={label} hint={hint} className={className}>
        <span className="tm-inp-well">
          <input
            className="tm-inp"
            value={value}
            onChange={(event) => onChange(event.target.value)}
            placeholder={placeholder}
          />
        </span>
      </ToolField>
    );
  }

  return (
    <ToolField label={label} hint={hint} className={className}>
      <input
        className="tm-tool-text-input"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
      />
    </ToolField>
  );
}
