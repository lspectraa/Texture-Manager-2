import { useId } from "react";
import { useTranslation } from "react-i18next";

type PathRowFieldProps = {
  label: string;
  /** Short display path (basename or shortened path), or the empty-state text. */
  display: string;
  empty: boolean;
  title?: string;
  hint?: string;
  disabled?: boolean;
  /** Path lives in the app sandbox (Android import), shown as a small chip. */
  sandbox?: boolean;
  onBrowse: () => void;
};

/**
 * Android path field (mock `.fld` + `.path-row`, SPEC §5.5): mono label above a 48px
 * inset row with the shortened path and a "›" mark. Tapping the row opens the picker.
 */
export function PathRowField({
  label,
  display,
  empty,
  title,
  hint,
  disabled = false,
  sandbox = false,
  onBrowse,
}: PathRowFieldProps) {
  const { t } = useTranslation("common");
  const labelId = useId();
  const valueId = useId();
  return (
    <div className="tm-fld">
      <span className="tm-fld-lab" id={labelId}>
        {label}
      </span>
      <button
        type="button"
        className="tm-path-row"
        onClick={onBrowse}
        disabled={disabled}
        title={title}
        aria-labelledby={`${labelId} ${valueId}`}
      >
        <span className={`tm-path-row-path${empty ? " is-empty" : ""}`} id={valueId}>
          {sandbox ? <span className="tm-path-row-chip">{t("appStorage")}</span> : null}
          {display}
        </span>
        <span className="tm-path-row-go" aria-hidden="true">
          ›
        </span>
      </button>
      {hint ? <span className="tm-fld-hint">{hint}</span> : null}
    </div>
  );
}
