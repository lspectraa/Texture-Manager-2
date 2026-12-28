import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { OperationProgress } from "../domain/operations";
import type { OperationProgressFeed } from "../domain/operationProgressFeed";
import { isTauriRuntime, requestOperationCancel } from "../services/tauriOperations";

type Rgb = [number, number, number];

const PROGRESS_COLOR_STOPS: Rgb[] = [
  [87, 182, 255],
  [77, 218, 255],
  [92, 241, 208],
  [129, 242, 146],
  [255, 209, 112],
];

const clamp01 = (value: number): number => Math.min(1, Math.max(0, value));

const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

const interpolateProgressColor = (ratio: number): Rgb => {
  const normalized = clamp01(ratio);
  const segmentCount = PROGRESS_COLOR_STOPS.length - 1;
  const scaled = normalized * segmentCount;
  const segmentIndex = Math.min(segmentCount - 1, Math.floor(scaled));
  const t = scaled - segmentIndex;
  const from = PROGRESS_COLOR_STOPS[segmentIndex];
  const to = PROGRESS_COLOR_STOPS[segmentIndex + 1];
  return [
    Math.round(lerp(from[0], to[0], t)),
    Math.round(lerp(from[1], to[1], t)),
    Math.round(lerp(from[2], to[2], t)),
  ];
};

const rgbCss = ([r, g, b]: Rgb): string => `rgb(${r} ${g} ${b})`;
const rgbaCss = ([r, g, b]: Rgb, alpha: number): string =>
  `rgb(${r} ${g} ${b} / ${clamp01(alpha)})`;

const operationWorkRatio = (progress: OperationProgress): number => {
  if (progress.spritesTotal > 0) {
    return clamp01(progress.spritesCompleted / progress.spritesTotal);
  }
  if ((progress.plistsTotal ?? 0) > 0) {
    return clamp01((progress.plistsCompleted ?? 0) / (progress.plistsTotal ?? 1));
  }
  return 0;
};

const formatEtaDuration = (ms: number): string => {
  const totalSec = Math.max(0, Math.round(ms / 1000));
  if (totalSec < 60) {
    return `${totalSec}s`;
  }
  const hours = Math.floor(totalSec / 3600);
  const minutes = Math.floor((totalSec % 3600) / 60);
  const seconds = totalSec % 60;
  if (hours > 0) {
    return seconds > 0
      ? `${hours}h ${minutes}m ${seconds}s`
      : `${hours}h ${minutes}m`;
  }
  return seconds > 0 ? `${minutes}m ${seconds}s` : `${minutes}m`;
};

const estimateRemainingMs = (
  startedAt: number,
  sampledAt: number,
  now: number,
  ratio: number,
): number | null => {
  if (ratio <= 0) {
    return null;
  }
  const sample = Math.max(sampledAt, startedAt);
  const clock = Math.max(now, sample);
  const elapsed = clock - startedAt;
  if (elapsed < 800) {
    return null;
  }
  return Math.max(0, elapsed * ((1 - ratio) / ratio));
};

export type OperationOverlayState = "working" | "success" | "warning" | "error";

type OperationProgressOverlayProps = {
  state: OperationOverlayState;
  feed: OperationProgressFeed;
};

/**
 * Blocks the app while an operation runs. It keeps the progress events and the timer of the
 * remaining time to itself: they arrive many times a second, and nothing else needs them.
 */
export function OperationProgressOverlay({ state, feed }: OperationProgressOverlayProps) {
  const { t } = useTranslation();
  const [progress, setProgress] = useState<OperationProgress | null>(feed.last);
  const [isCancelling, setIsCancelling] = useState(false);
  const [isCancelHovered, setIsCancelHovered] = useState(false);
  const [etaNow, setEtaNow] = useState(0);
  const lastRemainingMsRef = useRef<number | null>(null);

  useEffect(() => feed.subscribe(setProgress), [feed]);

  useEffect(() => {
    if (state !== "working") {
      return;
    }
    const tick = () => {
      setEtaNow(Date.now());
    };
    tick();
    const id = window.setInterval(tick, 250);
    return () => window.clearInterval(id);
  }, [state]);

  const progressRatio =
    progress !== null && progress.spritesTotal > 0
      ? Math.min(
          1,
          Math.max(0, progress.spritesCompleted / progress.spritesTotal),
        )
      : 0;
  const progressAccentRgb = interpolateProgressColor(progressRatio);
  const progressAccent = rgbCss(progressAccentRgb);
  const cancelHoverAccentRgb: Rgb = [255, 104, 126];
  const activeWorkingAccentRgb = isCancelHovered ? cancelHoverAccentRgb : progressAccentRgb;
  const activeWorkingAccent = rgbCss(activeWorkingAccentRgb);
  const spinnerAccent =
    state === "working"
      ? activeWorkingAccent
      : state === "warning"
        ? "hsl(44 88% 58%)"
        : state === "error"
          ? "hsl(351 84% 63%)"
          : progressAccent
  ;
  const showProgressDetails = state === "working";
  let remainingMs: number | null = lastRemainingMsRef.current;
  if (
    showProgressDetails &&
    progress &&
    feed.startedAt !== null
  ) {
    const nextRemaining = estimateRemainingMs(
      feed.startedAt,
      feed.lastAt ?? feed.startedAt,
      etaNow,
      operationWorkRatio(progress),
    );
    if (nextRemaining !== null) {
      lastRemainingMsRef.current = nextRemaining;
      remainingMs = nextRemaining;
    }
  } else if (!showProgressDetails) {
    remainingMs = null;
  }
  const progressCardStyle =
    state === "working"
      ? {
          borderColor: activeWorkingAccent,
          boxShadow: `0 0 0 1px ${rgbaCss(activeWorkingAccentRgb, 0.24)}, 0 30px 64px rgba(2, 8, 22, 0.6)`,
        }
      : undefined;
  const showCompletionCheck = state !== "working";
  const completionCheckClass =
    state === "warning"
      ? "tm-progress-check-warning"
      : state === "error"
        ? "tm-progress-check-error"
        : "tm-progress-check-success";

  return (
    <div
      className={`tm-progress-overlay tm-progress-state-${state}`}
      role="alertdialog"
      aria-busy="true"
      aria-live="polite"
      aria-label={t("reports:progress.aria")}
    >
      <div
        className={`tm-progress-card ${state !== "working" ? "tm-progress-complete" : ""}`}
        style={progressCardStyle}
      >
        {showCompletionCheck ? (
          <svg
            className={`tm-progress-check ${completionCheckClass}`}
            viewBox="0 0 64 64"
            aria-hidden="true"
          >
            <circle className="tm-progress-check-circle" cx="32" cy="32" r="26" />
            <path className="tm-progress-check-mark" d="M18 33.5 28.5 44 46 24" />
          </svg>
        ) : (
          <div
            className="tm-progress-spinner"
            style={{
              borderTopColor: spinnerAccent,
            }}
          />
        )}
        <p className="tm-progress-title">
          {isCancelling
            ? t("reports:progress.cancelling")
            : state === "success"
              ? t("reports:progress.completed")
              : state === "warning"
                ? t("reports:progress.completedWithWarnings")
                : state === "error"
                  ? t("reports:progress.completedWithErrors")
                  : t("reports:progress.working")}
        </p>
        {showProgressDetails && progress ? (
          <>
            <p className="tm-progress-sheet">
              <span className="tm-progress-label">
                {t("reports:progress.gamesheet")}
              </span>{" "}
              {progress.gamesheetName.trim() || "—"}
            </p>
            <p className="tm-progress-count">
              {t("reports:progress.sprites", {
                count: progress.spritesTotal,
                completed: progress.spritesCompleted,
                total: progress.spritesTotal,
              })}
            </p>
            {(progress.plistsTotal ?? 0) > 0 ? (
              <p className="tm-progress-count">
                {t("reports:progress.plists", {
                  count: progress.plistsTotal,
                  completed: progress.plistsCompleted ?? 0,
                  total: progress.plistsTotal,
                })}
              </p>
            ) : null}
          </>
        ) : null}
        {showProgressDetails && !progress ? (
          <p className="tm-progress-muted">
            {t("reports:progress.preparing")}
          </p>
        ) : null}
        {showProgressDetails && !isCancelling ? (
          <p className="tm-progress-count">
            {remainingMs === null
              ? t("reports:progress.remainingEstimating")
              : t("reports:progress.remaining", {
                  time:
                    remainingMs < 1000
                      ? "< 1s"
                      : formatEtaDuration(remainingMs),
                })}
          </p>
        ) : null}
        {showProgressDetails && isTauriRuntime() ? (
          <button
            type="button"
            className="tm-progress-cancel"
            disabled={isCancelling}
            onMouseEnter={() => setIsCancelHovered(true)}
            onMouseLeave={() => setIsCancelHovered(false)}
            onClick={() => {
              setIsCancelling(true);
              requestOperationCancel().catch(() => {
                setIsCancelling(false);
              });
            }}
          >
            {t("reports:progress.cancel")}
          </button>
        ) : null}
      </div>
    </div>
  );
}
