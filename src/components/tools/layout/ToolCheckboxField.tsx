type ToolCheckboxFieldProps = {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  hint?: string;
  disabled?: boolean;
};

export function ToolCheckboxField({
  label,
  checked,
  onChange,
  hint,
  disabled = false,
}: ToolCheckboxFieldProps) {
  // Checkbox A. The hidden spacer label lines the box up with a neighbouring
  // labelled stepper/input (mock `.fld-chk`); CSS drops it when no neighbour has a label.
  return (
    <div className="tm-fld-chk">
      <span className="tm-fld-lab tm-fld-lab-spacer" aria-hidden="true">
        {" "}
      </span>
      <label className="tm-chk">
        <input
          type="checkbox"
          checked={checked}
          disabled={disabled}
          onChange={(event) => onChange(event.target.checked)}
        />
        <span className="tm-chk-ui" aria-hidden="true" />
        {hint ? (
          <span className="tm-chk-copy">
            <span className="tm-chk-lab">{label}</span>
            <span className="tm-fld-hint">{hint}</span>
          </span>
        ) : (
          <span className="tm-chk-lab">{label}</span>
        )}
      </label>
    </div>
  );
}
