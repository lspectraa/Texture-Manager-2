import { useEffect, useRef, useState } from "react";
import { ChevronsRight, RefreshCw } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { MassFxOptions } from "../../../domain/massFx";
import { getMassFxPreview, type MassFxPreview } from "../../../services/tauriMassFx";
import { SegmentedControl } from "../layout";

/** Wait this long after the last change before asking for a new preview. */
const PREVIEW_DEBOUNCE_MS = 200;
/** Icons one preview shows; the engine allows up to 12. */
const PREVIEW_ICON_COUNT = 8;

type PreviewView = "after" | "both" | "before";
type PreviewBackdrop = "checker" | "dark" | "light";

/** The backgrounds an icon can be judged on, with the text that names each. */
const BACKDROPS = [
  { value: "checker", labelKey: "massFx.preview.backdropChecker" },
  { value: "dark", labelKey: "massFx.preview.backdropDark" },
  { value: "light", labelKey: "massFx.preview.backdropLight" },
] as const satisfies readonly { value: PreviewBackdrop; labelKey: string }[];

type PreviewPaneProps = {
  inputDir: string;
  options: MassFxOptions;
};

/**
 * A few icons of the pack with the style applied, drawn by the code a run uses. Every change of
 * the style asks for a new picture after a short pause.
 */
export function PreviewPane({ inputDir, options }: PreviewPaneProps) {
  const { t } = useTranslation("tools");
  const [preview, setPreview] = useState<MassFxPreview | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [offset, setOffset] = useState(0);
  const [reloadKey, setReloadKey] = useState(0);
  const [view, setView] = useState<PreviewView>("after");
  const [backdrop, setBackdrop] = useState<PreviewBackdrop>("checker");
  const generation = useRef(0);
  const reloadPending = useRef(false);
  const folder = inputDir.trim();

  // Another pack starts at its first sheets.
  useEffect(() => {
    setOffset(0);
  }, [folder]);

  useEffect(() => {
    const current = ++generation.current;
    if (!folder) {
      setPreview(null);
      setLoading(false);
      setStatus(t("massFx.preview.needsInput"));
      return;
    }
    setLoading(true);
    const timer = window.setTimeout(() => {
      // A reload is spent on the request that goes out. A change of the style during the pause
      // only puts that request off, and must not take the reload with it.
      const refresh = reloadPending.current;
      reloadPending.current = false;
      getMassFxPreview({ inputDir: folder, options, offset, limit: PREVIEW_ICON_COUNT, refresh })
        .then((result) => {
          if (current !== generation.current) return;
          if (result && "preview" in result) {
            setPreview(result.preview);
            setStatus(result.preview.icons.length === 0 ? t("massFx.preview.noIcons") : null);
          } else {
            setPreview(null);
            setStatus(result ? result.error : t("massFx.preview.appOnly"));
          }
        })
        .catch(() => {
          if (current !== generation.current) return;
          setPreview(null);
          setStatus(t("massFx.preview.failed"));
        })
        .finally(() => {
          if (current !== generation.current) return;
          setLoading(false);
        });
    }, PREVIEW_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [folder, options, offset, reloadKey, t]);

  const icons = preview?.icons ?? [];
  const sheetCount = preview?.sheetCount ?? 0;
  const pixelArt = icons.find((icon) => icon.pixelArt);
  const actionClass = "tm-btn tm-btn-ghost tm-btn--sm tm-fx-icon-btn";

  return (
    <div className={`tm-fx-preview${loading ? " is-loading" : ""}`} aria-busy={loading}>
      <div className="tm-fx-preview-bar">
        <SegmentedControl<PreviewView>
          value={view}
          onChange={setView}
          aria-label={t("massFx.preview.viewAria")}
          options={[
            { value: "after", label: t("massFx.preview.after") },
            { value: "both", label: t("massFx.preview.both") },
            { value: "before", label: t("massFx.preview.before") },
          ]}
        />
        <div
          className="tm-fx-backdrops"
          role="radiogroup"
          aria-label={t("massFx.preview.backdropAria")}
        >
          {BACKDROPS.map(({ value, labelKey }) => (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={backdrop === value}
              aria-label={t(labelKey)}
              title={t(labelKey)}
              className={`tm-fx-backdrop is-${value}${backdrop === value ? " is-on" : ""}`}
              onClick={() => setBackdrop(value)}
            />
          ))}
        </div>
      </div>
      {icons.length > 0 ? (
        <ul className={`tm-fx-preview-grid is-${backdrop} is-${view}`}>
          {icons.map((icon) => (
            <li className="tm-fx-preview-tile" key={icon.sheet} title={icon.frame}>
              <span className="tm-fx-preview-pics">
                {view !== "after" ? (
                  <img
                    className={icon.pixelArt ? "is-pixel" : undefined}
                    src={icon.before}
                    alt={t("massFx.preview.beforeAlt", { name: icon.sheet })}
                    draggable={false}
                  />
                ) : null}
                {view !== "before" ? (
                  <img
                    className={icon.pixelArt ? "is-pixel" : undefined}
                    src={icon.after}
                    alt={t("massFx.preview.afterAlt", { name: icon.sheet })}
                    draggable={false}
                  />
                ) : null}
              </span>
              <span className="tm-fx-preview-name">{icon.sheet}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="tm-fx-preview-status" role="status">
          {status ?? t("massFx.preview.loading")}
        </p>
      )}
      {icons.length > 0 && status ? (
        <p className="tm-fx-preview-status" role="status">
          {status}
        </p>
      ) : null}
      <div className="tm-fx-preview-foot">
        <span className="tm-fx-preview-note">
          {preview && icons.length > 0
            ? t("massFx.preview.summary", {
                shown: icons.length,
                total: sheetCount,
                quality: t(`massFx.preview.quality.${preview.quality}`),
              })
            : ""}
          {pixelArt ? ` ${t("massFx.preview.pixelArtNote", { block: pixelArt.block })}` : ""}
        </span>
        <span className="tm-fx-preview-actions">
          <button
            type="button"
            className={actionClass}
            disabled={!folder || loading || sheetCount <= icons.length}
            onClick={() => setOffset((preview?.offset ?? 0) + PREVIEW_ICON_COUNT)}
            aria-label={t("massFx.preview.moreIcons")}
            title={t("massFx.preview.moreIconsHint")}
          >
            <ChevronsRight size={15} strokeWidth={2} aria-hidden />
          </button>
          <button
            type="button"
            className={actionClass}
            disabled={!folder || loading}
            onClick={() => {
              reloadPending.current = true;
              setReloadKey((key) => key + 1);
            }}
            aria-label={t("massFx.preview.reload")}
            title={t("massFx.preview.reloadHint")}
          >
            <RefreshCw size={14} strokeWidth={2} aria-hidden />
          </button>
        </span>
      </div>
    </div>
  );
}
