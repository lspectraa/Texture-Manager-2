import { createContext, useContext } from "react";
import { useTranslation } from "react-i18next";
import { isMobileShell } from "../../../utils/platform";

export type ToolStat = {
  /** Mono kicker (already translated). */
  label: string;
  /** Value; empty/null renders the italic empty state. */
  value?: string | null;
  /** Text shown when `value` is empty (defaults to "None yet"). */
  empty?: string;
  title?: string;
};

export type ToolLastRun = {
  /** "Complete · 4.21 s" for the selected tool's last run. */
  summary: string;
  /** Files processed by that run (report.filesProcessed). */
  processed: number;
};

/** Last run of the selected tool, provided by the shell (App.tsx); null before a run. */
export const ToolLastRunContext = createContext<ToolLastRun | null>(null);

export function useToolLastRun(): ToolLastRun | null {
  return useContext(ToolLastRunContext);
}

/**
 * Session summary strip above a tool's panels (mock `.stat-strip`; Android shows a status line):
 * separate glass cells with an accent mono kicker and an ellipsized value.
 * The last cell is always "Last run".
 */
export function ToolStatStrip({
  stats,
  mobileStatus,
}: {
  stats: readonly ToolStat[];
  /** Android status-line text before the first run (e.g. "sheet.png · 12 families"). */
  mobileStatus?: string;
}) {
  const { t } = useTranslation("reports");
  const lastRun = useToolLastRun();
  if (isMobileShell()) {
    // Android collapses the strip into one status line (mock `.status-line`).
    return (
      <p className="tm-m-status-line" role="status">
        <i className="tm-m-status-dot" aria-hidden="true" />
        <span>{lastRun?.summary ?? mobileStatus ?? t("stats.idleLine")}</span>
      </p>
    );
  }
  const cells: ToolStat[] = [
    ...stats,
    { label: t("stats.lastRun"), value: lastRun?.summary ?? null, empty: t("stats.noRunYet") },
  ];
  return (
    <div className="tm-stat-strip" role="group" aria-label={t("stats.aria")}>
      {cells.map((cell) => {
        const value = cell.value?.trim() ? cell.value : null;
        return (
          <div className="tm-stat" key={cell.label}>
            <span className="tm-stat-k">{cell.label}</span>
            <span
              className={`tm-stat-v${value ? "" : " is-empty"}`}
              title={cell.title ?? value ?? undefined}
            >
              {value ?? cell.empty ?? t("stats.noneYet")}
            </span>
          </div>
        );
      })}
    </div>
  );
}
