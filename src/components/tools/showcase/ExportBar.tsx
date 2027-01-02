import { useEffect, useRef, useState } from "react";
import { Download, FolderOpen } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  SHOWCASE_FORMATS,
  showcaseFileName,
  showcaseSizeFor,
  type ShowcaseExported,
  type ShowcaseFormat,
  type ShowcaseRequestOptions,
  type ShowcaseSize,
} from "../../../domain/showcase";
import { pickUserSaveFile } from "../../../services/tauriPicker";
import { exportShowcase, openShowcaseFolder } from "../../../services/tauriShowcase";
import { invokeErrorMessage } from "../../../utils/invokeErrorMessage";
import { basenameForDisplay } from "../../../utils/pathDisplay";
import { AppSelect } from "../../AppSelect";
import { SegmentedControl, ToolField } from "../layout";
import { showcaseErrorText } from "./messages";

type ExportBarProps = {
  /** The sizes the picture on screen can be had in. Empty: there is nothing to export. */
  sizes: readonly ShowcaseSize[];
  options: ShowcaseRequestOptions;
  /** Names the file when the picture has no title. */
  packName: string;
};

type Outcome = { ok: true; file: ShowcaseExported } | { ok: false; error: string };

const MEGABYTE = 1024 * 1024;

/** Format, size, and the button that asks where to save. The pack's folder is never written to. */
export function ExportBar({ sizes, options, packName }: ExportBarProps) {
  const { t, i18n } = useTranslation("tools");
  const [format, setFormat] = useState<ShowcaseFormat>("png");
  const [scale, setScale] = useState(100);
  const [saving, setSaving] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [folderError, setFolderError] = useState<string | null>(null);
  /** One save dialog at a time. */
  const busy = useRef(false);
  const size = showcaseSizeFor(sizes, scale);
  /** Counts the pictures. An export can end when the one it wrote is no longer on screen. */
  const picture = useRef(0);
  const sizeKey = size ? `${size.scale} ${size.width} ${size.height}` : "";

  // What was saved is no longer the picture on screen. Another pack has no sizes until it is drawn.
  useEffect(() => {
    picture.current += 1;
    setOutcome(null);
    setFolderError(null);
  }, [options, format, sizeKey, packName]);

  const save = async (): Promise<void> => {
    if (!size || busy.current) {
      return;
    }
    busy.current = true;
    const exported = picture.current;
    setOutcome(null);
    setFolderError(null);
    try {
      const picked = await pickUserSaveFile({
        title: t("showcase.export.dialogTitle"),
        defaultName: showcaseFileName(options.title || packName, size, format),
        extensions: [format],
        filterName: t(`showcase.export.filters.${format}`),
      });
      if (!picked) {
        return;
      }
      setSaving(true);
      const answer = await exportShowcase({ dest: picked.path, format, scale: size.scale, options });
      if (!answer.ok) {
        // Also for a picture from before: nobody would know that its file is missing.
        setOutcome({ ok: false, error: showcaseErrorText(t, answer.error) });
      } else if (exported === picture.current) {
        setOutcome({ ok: true, file: answer.value });
      }
    } catch (err) {
      setOutcome({ ok: false, error: showcaseErrorText(t, invokeErrorMessage(err, "")) });
    } finally {
      busy.current = false;
      setSaving(false);
    }
  };

  const openFolder = async (): Promise<void> => {
    const answer = await openShowcaseFolder();
    setFolderError(answer.ok ? null : showcaseErrorText(t, answer.error));
  };

  const megabytes = (bytes: number): string =>
    new Intl.NumberFormat(i18n.language, { maximumFractionDigits: 1, minimumFractionDigits: 1 }).format(
      Math.max(0.1, bytes / MEGABYTE),
    );

  return (
    <footer className="tm-sc-export">
      <div className="tm-sc-export-row">
        <div className="tm-fld tm-sc-format">
          <span className="tm-fld-lab">{t("showcase.export.format")}</span>
          <SegmentedControl<ShowcaseFormat>
            aria-label={t("showcase.export.format")}
            value={format}
            options={SHOWCASE_FORMATS.map((value) => ({ value, label: value.toUpperCase() }))}
            onChange={setFormat}
          />
        </div>
        <ToolField className="tm-sc-size" label={t("showcase.export.size")}>
          {/* At the root of the page: it opens upwards there, where the room is. */}
          <AppSelect
            portal
            aria-label={t("showcase.export.size")}
            menuClassName="tm-sc-menu"
            value={size ? String(size.scale) : ""}
            disabled={!size}
            options={
              size
                ? sizes.map((entry) => ({
                    value: String(entry.scale),
                    label: `${entry.width} × ${entry.height}`,
                  }))
                : [{ value: "", label: "—" }]
            }
            onChange={(value) => setScale(Number(value))}
          />
        </ToolField>
        <button
          type="button"
          className="tm-btn tm-btn-primary"
          disabled={!size || saving}
          onClick={() => void save()}
        >
          <Download size={16} strokeWidth={2} aria-hidden />
          {t(saving ? "showcase.export.saving" : "showcase.export.button")}
        </button>
      </div>
      {outcome?.ok ? (
        <div className="tm-sc-saved" role="status">
          <span>
            {t("showcase.export.saved", {
              file: basenameForDisplay(outcome.file.path),
              width: outcome.file.width,
              height: outcome.file.height,
              megabytes: megabytes(outcome.file.bytes),
            })}
          </span>
          <button
            type="button"
            className="tm-btn tm-btn-ghost tm-btn--sm"
            onClick={() => void openFolder()}
          >
            <FolderOpen size={14} strokeWidth={2} aria-hidden />
            {t("showcase.export.openFolder")}
          </button>
          {folderError === null ? null : (
            <p className="tm-sc-saved-error" role="alert">
              {t("showcase.export.openFailed", { reason: folderError })}
            </p>
          )}
        </div>
      ) : outcome ? (
        <p className="tm-sc-saved is-error" role="alert">
          {t("showcase.export.failed", { reason: outcome.error })}
        </p>
      ) : (
        <p className="tm-fld-hint">{t("showcase.export.untouched")}</p>
      )}
    </footer>
  );
}
