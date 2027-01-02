import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { ShowcasePreview } from "../../../domain/showcase";
import { SegmentedControl } from "../layout";

type ShowcaseView = "whole" | "width";

type ShowcaseStageProps = {
  preview: ShowcasePreview | null;
  /** The picture on screen is an older one while the next is drawn. */
  busy: boolean;
  error: string | null;
  /** Shown in place of a picture: no pack is open, or it has nothing to show. */
  message: string | null;
  title: string;
  children: ReactNode;
};

/** The picture as it will be exported, and under it the export itself. */
export function ShowcaseStage({ preview, busy, error, message, title, children }: ShowcaseStageProps) {
  const { t } = useTranslation("tools");
  const [view, setView] = useState<ShowcaseView>("whole");
  const plain = preview?.sizes[0];
  return (
    <section className="tm-sc-stage" aria-label={t("showcase.preview.title")}>
      <header className="tm-sc-stage-head">
        <h3>{t("showcase.preview.title")}</h3>
        <SegmentedControl<ShowcaseView>
          className="tm-sc-view"
          aria-label={t("showcase.preview.view")}
          value={view}
          disabled={!preview || message !== null}
          options={[
            { value: "whole", label: t("showcase.preview.whole") },
            { value: "width", label: t("showcase.preview.width") },
          ]}
          onChange={setView}
        />
      </header>
      <div className={`tm-sc-view-area is-${view}${busy ? " is-busy" : ""}`} aria-busy={busy}>
        {message !== null ? (
          <p className="tm-sc-empty">{message}</p>
        ) : preview && plain ? (
          <img
            src={preview.dataUrl}
            alt={t("showcase.preview.alt", { name: title })}
            width={plain.width}
            height={plain.height}
            draggable={false}
          />
        ) : error ? null : (
          <p className="tm-sc-empty" role="status">
            {t("showcase.preview.drawing")}
          </p>
        )}
        {error ? (
          <p className="tm-sc-stage-error" role="alert">
            {error}
          </p>
        ) : null}
      </div>
      {children}
    </section>
  );
}
