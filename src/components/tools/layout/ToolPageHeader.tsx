import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { AppToolId, getToolMeta } from "../../../config/toolNavigation";
import { isMobileShell } from "../../../utils/platform";

type ToolPageHeaderProps = {
  toolId: AppToolId;
  description?: ReactNode;
};

export function ToolPageHeader({ toolId, description }: ToolPageHeaderProps) {
  const { t } = useTranslation("navigation");
  const meta = getToolMeta(toolId);
  // PC renders the crescent-moon `.tool-top` once in the shell (ToolTop), not per panel.
  if (!meta || !isMobileShell()) {
    return null;
  }

  const ToolIcon = meta.icon;

  return (
    <header className="tm-tool-page-header">
      <div className="tm-tool-page-header-main">
        <span className="tm-tool-page-header-icon" aria-hidden>
          <ToolIcon size={24} strokeWidth={1.75} />
        </span>
        <div className="tm-tool-page-header-copy">
          <h2 className="tm-tool-page-title">{t(meta.label)}</h2>
          <p className="tm-tool-page-description">
            {description ?? t(meta.description)}
          </p>
        </div>
      </div>
    </header>
  );
}
