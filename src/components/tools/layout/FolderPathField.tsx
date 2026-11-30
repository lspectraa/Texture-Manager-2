import { FolderOpen } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  basenameForDisplay,
  shortenPathForDisplay,
} from "../../../utils/pathDisplay";
import { isMobileShell } from "../../../utils/platform";
import { PickFolderFn } from "../types";
import { ToolField } from "./ToolField";

type FolderPathFieldProps = {
  label: string;
  value: string;
  onChange: (value: string) => void;
  pickFolder: PickFolderFn;
  placeholder?: string;
  onBrowse?: (path: string) => void;
  compact?: boolean;
  sandboxImported?: boolean;
  hint?: string;
};

export function FolderPathField({
  label,
  value,
  onChange,
  pickFolder,
  placeholder = "C:/path/to/folder",
  onBrowse,
  compact,
  sandboxImported = false,
  hint,
}: FolderPathFieldProps) {
  const { t } = useTranslation("common");
  const mobile = isMobileShell();
  const nameOnly = compact ?? mobile;
  const displayValue = nameOnly
    ? value.trim()
      ? shortenPathForDisplay(value) || basenameForDisplay(value)
      : t("noFolderSelected")
    : value;
  const showSandboxChip = mobile && sandboxImported && value.trim().length > 0;
  const browse = () =>
    pickFolder((path) => {
      if (onBrowse) {
        onBrowse(path);
        return;
      }
      onChange(path);
    });

  if (!mobile) {
    // PC text/path input C: inset well with corner ticks + ghost Browse pill (SPEC §6).
    return (
      <ToolField label={label} hint={hint}>
        <span className="tm-fld-path">
          <span className="tm-inp-well">
            {compact ? (
              <span
                className={`tm-inp-static${value.trim() ? "" : " is-empty"}`}
                title={value || undefined}
              >
                {displayValue}
              </span>
            ) : (
              <input
                className="tm-inp"
                value={value}
                onChange={(event) => onChange(event.target.value)}
                placeholder={placeholder}
              />
            )}
          </span>
          <button type="button" className="tm-btn tm-btn-ghost" onClick={browse}>
            {t("browse")}
          </button>
        </span>
      </ToolField>
    );
  }

  return (
    <ToolField label={label}>
      <div className={`tm-tool-path-input${nameOnly ? " tm-tool-path-input--compact" : ""}`}>
        {nameOnly ? (
          <p className="tm-tool-path-name" title={value || undefined}>
            {showSandboxChip ? (
              <span
                className="tm-tool-path-sandbox-chip"
                title={t("appStorage")}
              >
                {t("appStorage")}
              </span>
            ) : null}
            <span className="tm-tool-path-name-text">{displayValue}</span>
          </p>
        ) : (
          <input
            value={value}
            onChange={(event) => onChange(event.target.value)}
            placeholder={placeholder}
          />
        )}
        <button
          type="button"
          className="tm-tool-path-browse"
          onClick={browse}
        >
          <FolderOpen size={15} />
          {t("browse")}
        </button>
      </div>
    </ToolField>
  );
}
