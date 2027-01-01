import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, Images } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  ALL_SPRITES_FILTER,
  filterPackSprites,
  LOOSE_IMAGES_FILTER,
  packSheetFilters,
  packSpriteTiles,
  type PackSprites,
} from "../../../domain/packSprites";
import { useMobileBackLayer } from "../../../hooks/useMobileBackLayer";
import { useSavePackSprite } from "../../../hooks/useSavePackSprite";
import { browsePackSprites, closePackBrowser } from "../../../services/tauriPackSprites";
import { invokeErrorMessage } from "../../../utils/invokeErrorMessage";
import { redactAbsolutePathsInText } from "../../../utils/pathDisplay";
import { isMobileShell } from "../../../utils/platform";
import type { AppSelectOption } from "../../AppSelect";
import { ToolSection, ToolSelectField, ToolTextField } from "../layout";
import { PackSpriteGrid } from "./PackSpriteGrid";

type PackSpriteBrowserProps = {
  packDir: string;
  packTitle: string;
  onClose: () => void;
};

/** View of the sprites in an installed pack. Each can be saved as a PNG outside the pack. */
export function PackSpriteBrowser({ packDir, packTitle, onClose }: PackSpriteBrowserProps) {
  const { t } = useTranslation(["tools", "errors"]);
  const [sprites, setSprites] = useState<PackSprites | null>(null);
  /** Reason from the backend. Empty when there is none, `null` when nothing failed. */
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState(ALL_SPRITES_FILTER);
  const { notice, saveSprite } = useSavePackSprite(packDir);
  const close = useMobileBackLayer(isMobileShell(), onClose);

  useEffect(() => {
    let cancelled = false;
    setSprites(null);
    setError(null);
    browsePackSprites(packDir)
      .then((listed) => {
        if (!cancelled) {
          setSprites(listed);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(redactAbsolutePathsInText(invokeErrorMessage(err, "")));
        }
      });
    return () => {
      cancelled = true;
      void closePackBrowser().catch(() => undefined);
    };
  }, [packDir]);

  const tiles = useMemo(() => (sprites ? packSpriteTiles(sprites) : []), [sprites]);
  const shown = useMemo(() => filterPackSprites(tiles, search, filter), [filter, search, tiles]);
  const filterOptions = useMemo((): AppSelectOption[] => {
    const options: AppSelectOption[] = [
      { value: ALL_SPRITES_FILTER, label: t("packInstaller.spritesAllSheets") },
    ];
    if (sprites?.images.length) {
      options.push({
        value: LOOSE_IMAGES_FILTER,
        label: t("packInstaller.spritesLooseImages"),
        description: t("packInstaller.spritesCount", { count: sprites.images.length }),
      });
    }
    for (const entry of packSheetFilters(sprites?.sheets ?? [])) {
      options.push({
        value: entry.value,
        label:
          entry.kind === "folder"
            ? t("packInstaller.spritesWholeFolder", { folder: entry.label })
            : entry.label,
        description: t("packInstaller.spritesCount", { count: entry.spriteCount }),
        group: entry.folder || t("packInstaller.spritesPackFolder"),
      });
    }
    return options;
  }, [sprites, t]);

  const unreadable = sprites?.unreadable ?? [];

  return (
    <ToolSection
      className="tm-pack-sprites"
      title={packTitle}
      subtitle={t("packInstaller.spritesDescription")}
      icon={Images}
    >
      <div className="tm-pack-library-toolbar">
        <button type="button" className="tm-tool-path-browse" onClick={close}>
          <ArrowLeft size={15} />
          {t("packInstaller.spritesBack")}
        </button>
        <div className="tm-pack-sprites-notice" role="status">
          {notice ? (
            <div className={`tm-pack-status tm-pack-status-${notice.tone}`}>
              <div>
                <p>{notice.message}</p>
                {notice.tone === "error" && notice.reason ? (
                  <p className="tm-pack-status-detail">{notice.reason}</p>
                ) : null}
              </div>
            </div>
          ) : null}
        </div>
        {sprites ? (
          <span className="tm-pack-sprites-count" role="status">
            {shown.length === tiles.length
              ? t("packInstaller.spritesCount", { count: tiles.length })
              : t("packInstaller.spritesCountFiltered", {
                  shown: shown.length,
                  total: tiles.length,
                })}
          </span>
        ) : null}
      </div>

      {error !== null ? (
        <p className="tm-tool-inline-error" role="alert">
          {error || t("errors:packInstaller.browseSpritesFailed")}
        </p>
      ) : sprites === null ? (
        <p className="tm-tool-section-note" role="status">
          {t("packInstaller.spritesLoading")}
        </p>
      ) : tiles.length === 0 ? (
        <div className="tm-pack-library-empty">
          <p>{t("packInstaller.spritesEmpty")}</p>
        </div>
      ) : (
        <>
          <div className="tm-pack-sprites-filters">
            <ToolTextField
              label={t("packInstaller.spritesSearch")}
              value={search}
              placeholder={t("packInstaller.spritesSearchPlaceholder")}
              onChange={setSearch}
            />
            <ToolSelectField
              label={t("packInstaller.spritesSheet")}
              value={filter}
              options={filterOptions}
              onChange={setFilter}
              menuClassName="tm-menu-recolor-sheet-menu"
            />
          </div>
          {shown.length === 0 ? (
            <div className="tm-pack-library-empty">
              <p>{t("packInstaller.spritesNoMatch")}</p>
            </div>
          ) : (
            <PackSpriteGrid
              packDir={packDir}
              tiles={shown}
              label={t("packInstaller.spritesGridAria", { name: packTitle })}
              onSave={(tile) => void saveSprite(tile)}
            />
          )}
        </>
      )}
      {unreadable.length > 0 ? (
        <p className="tm-tool-section-note" title={unreadable.join("\n")}>
          {t("packInstaller.spritesUnreadable", { count: unreadable.length })}
        </p>
      ) : null}
    </ToolSection>
  );
}
