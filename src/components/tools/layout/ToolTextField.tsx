import { ToolField } from "./ToolField";

type ToolTextFieldProps = {
  label: string;
  hint?: string;
  className?: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  maxLength?: number;
};

export function ToolTextField({
  label,
  hint,
  className,
  value,
  onChange,
  placeholder,
  maxLength,
}: ToolTextFieldProps) {
  return (
    <ToolField label={label} hint={hint} className={className}>
      <span className="tm-inp-well">
        <input
          className="tm-inp"
          value={value}
          onChange={(event) => onChange(event.target.value)}
          placeholder={placeholder}
          maxLength={maxLength}
        />
      </span>
    </ToolField>
  );
}
