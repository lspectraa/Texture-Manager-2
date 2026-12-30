import { PaintBucket } from "lucide-react";
import { useTranslation } from "react-i18next";

type IconEditorGeneratedSecondaryControlsProps = {
  hasPrimary: boolean;
  /** The last attempt found no see-through area to fill in this component. */
  nothingToFill: boolean;
  disabled: boolean;
  onGenerate: () => void;
};

export function IconEditorGeneratedSecondaryControls({
  hasPrimary,
  nothingToFill,
  disabled,
  onGenerate,
}: IconEditorGeneratedSecondaryControlsProps) {
  const { t } = useTranslation("iconEditor");

  return (
    <section
      className="tm-icon-editor-plist-section"
      aria-labelledby="plist-generated-secondary-title"
    >
      <h4 id="plist-generated-secondary-title" className="tm-icon-editor-plist-section-title">
        {t("generatedSecondary.title")}
      </h4>
      <button
        type="button"
        className="tm-primary-btn tm-icon-editor-generate-secondary-btn"
        disabled={disabled || !hasPrimary}
        onClick={onGenerate}
      >
        <PaintBucket size={14} aria-hidden />
        {t("generatedSecondary.generate")}
      </button>
      <p className="tm-icon-editor-generated-glow-hint">{t("generatedSecondary.hint")}</p>
      {!hasPrimary ? (
        <p className="tm-icon-editor-generated-glow-warning">
          {t("generatedSecondary.needsPrimary")}
        </p>
      ) : nothingToFill ? (
        <p className="tm-icon-editor-generated-glow-warning" role="status">
          {t("generatedSecondary.nothingToFill")}
        </p>
      ) : null}
    </section>
  );
}
