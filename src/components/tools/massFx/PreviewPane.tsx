import { useEffect, useRef, useState } from "react";
import { RefreshCw } from "lucide-react";
import { useTranslation } from "react-i18next";
import { MASS_FX_PREVIEW_BUSY_AFTER_MS, type MassFxOptions } from "../../../domain/massFx";
import { useDrawnOptions } from "../../../hooks/useCustomPatterns";
import { useLatestOnly } from "../../../hooks/useLatestOnly";
import { getMassFxPreview, type MassFxPreview } from "../../../services/tauriMassFx";
import { SegmentedControl } from "../layout";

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

/** What the engine was last asked about. `before` says whether its answer has those pictures. */
type Asked = {
  folder: string;
  options: MassFxOptions;
  reloadKey: number;
  before: boolean;
  t: unknown;
};

/**
 * The first icon of every type in the pack with the style applied, drawn by the code a run uses.
 * Every change of the options asks for a new picture at once. One question is out at a time, and
 * of the changes made while it is, only the last is asked about.
 */
export function PreviewPane({ inputDir, options: style }: PreviewPaneProps) {
  const { t } = useTranslation("tools");
  const options = useDrawnOptions(style);
  const [preview, setPreview] = useState<MassFxPreview | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [view, setView] = useState<PreviewView>("after");
  const [backdrop, setBackdrop] = useState<PreviewBackdrop>("checker");
  const { queue, busy } = useLatestOnly(MASS_FX_PREVIEW_BUSY_AFTER_MS);
  const reloadPending = useRef(false);
  const asked = useRef<Asked | null>(null);
  const folder = inputDir.trim();
  const folderRef = useRef(folder);
  folderRef.current = folder;
  // The pictures without the style are asked for only by a view that shows them.
  const showsBefore = view !== "after";

  useEffect(() => {
    const last = asked.current;
    if (
      last &&
      last.folder === folder &&
      last.options === options &&
      last.reloadKey === reloadKey &&
      last.t === t &&
      (last.before || !showsBefore)
    ) {
      // Only the view changed, and to one that shows nothing the last answer is without.
      return;
    }
    asked.current = { folder, options, reloadKey, before: showsBefore, t };
    if (!folder) {
      queue.drop();
      setPreview(null);
      setStatus(t("massFx.preview.needsInput"));
      return;
    }
    queue.ask(async () => {
      // A reload is spent on the request that goes out. A change of the style while that request
      // waits for the one before it takes its place, and must not take the reload with it.
      const refresh = reloadPending.current;
      reloadPending.current = false;
      const result = await getMassFxPreview({
        inputDir: folder,
        options,
        refresh,
        includeBefore: showsBefore,
      }).catch(() => "failed" as const);
      // An answer about a folder the tool has left says nothing about the one it shows now.
      if (folderRef.current !== folder) {
        return;
      }
      if (result === "failed") {
        setPreview(null);
        setStatus(t("massFx.preview.failed"));
      } else if (result && "preview" in result) {
        setPreview(result.preview);
        setStatus(result.preview.icons.length === 0 ? t("massFx.preview.noIcons") : null);
      } else {
        setPreview(null);
        setStatus(result ? result.error : t("massFx.preview.appOnly"));
      }
    });
  }, [folder, options, queue, reloadKey, showsBefore, t]);

  const icons = preview?.icons ?? [];
  // One quality, unless the pack has some icon types only in a lower one.
  const qualities = [...new Set(icons.map((icon) => icon.quality))];
  const pixelArt = icons.find((icon) => icon.pixelArt);
  const actionClass = "tm-btn tm-btn-ghost tm-btn--sm tm-fx-icon-btn";

  return (
    <div className={`tm-fx-preview${busy ? " is-loading" : ""}`} aria-busy={busy}>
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
                {/* Until the answer that has them is here, there is no such picture to show. */}
                {showsBefore && icon.before ? (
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
          {icons.length > 0
            ? t("massFx.preview.summary", {
                quality: qualities
                  .map((quality) => t(`massFx.preview.quality.${quality}`))
                  .join(", "),
              })
            : ""}
          {pixelArt ? ` ${t("massFx.preview.pixelArtNote", { block: pixelArt.block })}` : ""}
        </span>
        <span className="tm-fx-preview-actions">
          <button
            type="button"
            className={actionClass}
            disabled={!folder || busy}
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
