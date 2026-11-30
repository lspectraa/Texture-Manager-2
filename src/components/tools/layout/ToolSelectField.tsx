import { AppSelect, type AppSelectOption } from "../../AppSelect";
import { isMobileShell } from "../../../utils/platform";
import { SegmentedControl } from "./SegmentedControl";
import { ToolField } from "./ToolField";

type ToolSelectFieldProps = {
  label: string;
  hint?: string;
  value: string;
  options: readonly string[] | readonly AppSelectOption[];
  onChange: (value: string) => void;
  disabled?: boolean;
  className?: string;
  selectClassName?: string;
  menuClassName?: string;
  /**
   * SPEC §6: few short choices render as Dropdown B (segmented) on PC; longer
   * lists stay Dropdown A (hairline select). Mobile keeps the select.
   */
  variant?: "select" | "segmented";
};

export function ToolSelectField({
  label,
  hint,
  value,
  options,
  onChange,
  disabled = false,
  className,
  selectClassName,
  menuClassName,
  variant = "select",
}: ToolSelectFieldProps) {
  const selectOptions: AppSelectOption[] = options.map((option) =>
    typeof option === "string" ? { value: option, label: option } : option,
  );

  if (variant === "segmented" && !isMobileShell()) {
    return (
      <div className={`tm-fld${className ? ` ${className}` : ""}`}>
        <span className="tm-fld-lab">{label}</span>
        <SegmentedControl
          value={value}
          options={selectOptions}
          onChange={onChange}
          disabled={disabled}
          aria-label={label}
        />
        {hint ? <span className="tm-fld-hint">{hint}</span> : null}
      </div>
    );
  }

  return (
    <ToolField label={label} hint={hint} className={className}>
      <AppSelect
        value={value}
        options={selectOptions}
        onChange={onChange}
        disabled={disabled}
        aria-label={label}
        className={selectClassName}
        menuClassName={menuClassName}
      />
    </ToolField>
  );
}
