import type { LucideIcon } from "lucide-react";
import { useTranslation } from "react-i18next";
import { basenameForDisplay } from "../../../utils/pathDisplay";
import { isMobileShell } from "../../../utils/platform";
import { PathRowField } from "./PathRowField";

type ToolFilePathFieldProps = {
  label: string;
  hint?: string;
  value: string;
  placeholder?: string;
  browseLabel?: string;
  /** Kept for callers; the redesigned Browse buttons are text-only. */
  browseIcon?: LucideIcon;
  disabled?: boolean;
  compact?: boolean;
  sandboxImported?: boolean;
  onBrowse: () => void;
};

export function ToolFilePathField({
  label,
  hint,
  value,
  placeholder,
  browseLabel,
  browseIcon: _browseIcon,
  disabled = false,
  compact,
  sandboxImported = false,
  onBrowse,
}: ToolFilePathFieldProps) {
  const { t } = useTranslation("common");
  const resolvedPlaceholder = placeholder ?? t("selectFile");
  const resolvedBrowseLabel = browseLabel ?? t("browse");
  const mobile = isMobileShell();
  const nameOnly = compact ?? mobile;
  const displayValue = nameOnly
    ? value.trim()
      ? basenameForDisplay(value)
      : resolvedPlaceholder
    : value;
  const showSandboxChip = mobile && sandboxImported && value.trim().length > 0;

  if (!mobile) {
    // PC text/path input C: read-only inset well (file pickers own the value) + ghost Browse.
    return (
      <label className="tm-fld">
        <span className="tm-fld-lab">{label}</span>
        <span className="tm-fld-path">
          <span className="tm-inp-well">
            {nameOnly ? (
              <span
                className={`tm-inp-static${value.trim() ? "" : " is-empty"}`}
                title={value || undefined}
              >
                {displayValue}
              </span>
            ) : (
              <input
                className="tm-inp"
                value={displayValue}
                readOnly
                placeholder={resolvedPlaceholder}
                disabled={disabled}
                title={value || undefined}
              />
            )}
          </span>
          <button
            type="button"
            className="tm-btn tm-btn-ghost"
            onClick={onBrowse}
            disabled={disabled}
          >
            {resolvedBrowseLabel}
          </button>
        </span>
        {hint ? <span className="tm-fld-hint">{hint}</span> : null}
      </label>
    );
  }

  return (
    <PathRowField
      label={label}
      display={displayValue}
      empty={!value.trim()}
      title={value || undefined}
      hint={hint}
      disabled={disabled}
      sandbox={showSandboxChip}
      onBrowse={onBrowse}
    />
  );
}
