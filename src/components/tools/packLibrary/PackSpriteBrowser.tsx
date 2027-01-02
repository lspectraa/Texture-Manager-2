import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, Images, RefreshCw } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  ALL_SPRITES_FILTER,
  filterPackSprites,
  LOOSE_IMAGES_FILTER,
  packSheetFilters,
  packSpriteTiles,
  type PackSprites,
  type PackSpriteTile,
} from "../../../domain/packSprites";
import { useImageEditors } from "../../../hooks/useImageEditors";
import { useMobileBackLayer } from "../../../hooks/useMobileBackLayer";
import { useSavePackSprite } from "../../../hooks/useSavePackSprite";
import { useWindowReturn } from "../../../hooks/useWindowReturn";
import { DEFAULT_IMAGE_APP_ID, openPackImage } from "../../../services/tauriImageEditors";
import {
  browsePackSprites,
  closePackBrowser,
  refreshPackBrowser,
} from "../../../services/tauriPackSprites";
import { invokeErrorMessage } from "../../../utils/invokeErrorMessage";
import { basenameForDisplay, redactAbsolutePathsInText } from "../../../utils/pathDisplay";
import { isMobileShell } from "../../../utils/platform";
import type { AppSelectOption } from "../../AppSelect";
import type { ContextMenuAnchor } from "../../ContextMenu";
import { OverlayPortal } from "../../OverlayPortal";
import { ToolSection, ToolSelectField, ToolTextField } from "../layout";
import { PackSpriteGrid } from "./PackSpriteGrid";
import { PackSpriteMenu } from "./PackSpriteMenu";

type PackSpriteBrowserProps = {
  packDir: string;
  packTitle: string;
  onClose: () => void;
};

/** How the last "Open in…" or refresh went. */
type OpenStatus = { tone: "info" | "error"; text: string };

/**
 * The sprites in an installed pack. Each can be saved as a PNG outside the pack, and on a computer
 * its image can be opened in an image editor.
 */
export function PackSpriteBrowser({ packDir, packTitle, onClose }: PackSpriteBrowserProps) {
  const { t } = useTranslation(["tools", "errors"]);
  const [sprites, setSprites] = useState<PackSprites | null>(null);
  /** Reason from the backend. Empty when there is none, `null` when nothing failed. */
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState(ALL_SPRITES_FILTER);
  const mobileShell = isMobileShell();
  const close = useMobileBackLayer(mobileShell, onClose);
  /** Goes up with every new listing, so that the pictures are loaded again. */
  const [version, setVersion] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const [menu, setMenu] = useState<{ tile: PackSpriteTile; anchor: ContextMenuAnchor } | null>(
    null,
  );
  const [status, setStatus] = useState<OpenStatus | null>(null);
  const openRequest = useRef(0);
  const { editors, preferredId, used, choose } = useImageEditors(!mobileShell);
  const { notice, clearNotice, saveSprite } = useSavePackSprite(packDir);

  useEffect(() => {
    let cancelled = false;
    setSprites(null);
    setError(null);
    browsePackSprites(packDir)
      .then((listed) => {
        if (!cancelled) {
          setSprites(listed);
          setVersion((current) => current + 1);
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

  // An image editor saves while this window is in the background, so coming back is the moment to
  // look. Only the sizes and times of the files are compared unless something changed.
  const checkingRef = useRef(false);
  const shownDirRef = useRef<string | null>(packDir);
  useEffect(() => {
    shownDirRef.current = packDir;
    return () => {
      shownDirRef.current = null;
    };
  }, [packDir]);
  useWindowReturn(sprites !== null && !mobileShell, () => {
    if (checkingRef.current) {
      return;
    }
    checkingRef.current = true;
    refreshPackBrowser(packDir)
      .then((changed) => {
        if (changed && shownDirRef.current === packDir) {
          setSprites(changed);
          setVersion((current) => current + 1);
        }
      })
      // The list stays as it is. The Refresh button tells what is wrong.
      .catch(() => undefined)
      .finally(() => {
        checkingRef.current = false;
      });
  });

  const refresh = async (): Promise<void> => {
    setRefreshing(true);
    setStatus(null);
    clearNotice();
    try {
      setSprites(await browsePackSprites(packDir));
      setVersion((current) => current + 1);
      setError(null);
    } catch (err: unknown) {
      setError(redactAbsolutePathsInText(invokeErrorMessage(err, "")));
    } finally {
      setRefreshing(false);
    }
  };

  const openIn = async (tile: PackSpriteTile, editorId: string, appName: string): Promise<void> => {
    const request = ++openRequest.current;
    const values = { file: basenameForDisplay(tile.file), app: appName };
    clearNotice();
    setStatus({ tone: "info", text: t("packInstaller.openInWorking", values) });
    let result: OpenStatus;
    try {
      await openPackImage(packDir, tile, editorId);
      used(editorId);
      result = { tone: "info", text: t("packInstaller.openInDone", values) };
    } catch (err: unknown) {
      const reason = redactAbsolutePathsInText(invokeErrorMessage(err, ""));
      result = {
        tone: "error",
        text: `${t("errors:packInstaller.openInFailed", values)} ${reason}`.trim(),
      };
    }
    // Another file can have been opened while the app started.
    if (request === openRequest.current) {
      setStatus(result);
    }
  };

  const appName = (editorId: string): string =>
    editors.find(({ id }) => id === editorId)?.name ?? t("packInstaller.openInSystemApp");

  const openInOther = async (tile: PackSpriteTile): Promise<void> => {
    try {
      const editor = await choose(t("packInstaller.openInChooseTitle"));
      if (editor) {
        await openIn(tile, editor.id, editor.name);
      }
    } catch (err: unknown) {
      const reason = redactAbsolutePathsInText(invokeErrorMessage(err, ""));
      clearNotice();
      setStatus({
        tone: "error",
        text: `${t("errors:packInstaller.openInChooseFailed")} ${reason}`.trim(),
      });
    }
  };

  /** Only the last action has a message, so saving removes the one of "Open in…". */
  const save = (tile: PackSpriteTile): void => {
    setStatus(null);
    void saveSprite(tile);
  };

  const openMenu = useCallback((tile: PackSpriteTile, anchor: ContextMenuAnchor): void => {
    setMenu({ tile, anchor });
  }, []);

  const tiles = useMemo(() => (sprites ? packSpriteTiles(sprites) : []), [sprites]);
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

  // The chosen sheet can be gone after a refresh.
  const shownFilter = filterOptions.some(({ value }) => value === filter)
    ? filter
    : ALL_SPRITES_FILTER;
  const shown = useMemo(
    () => filterPackSprites(tiles, search, shownFilter),
    [search, shownFilter, tiles],
  );

  const unreadable = sprites?.unreadable ?? [];

  return (
    <ToolSection
      className="tm-pack-sprites"
      title={packTitle}
      subtitle={t(
        mobileShell ? "packInstaller.spritesDescription" : "packInstaller.spritesDescriptionOpenIn",
      )}
      icon={Images}
    >
      <div className="tm-pack-library-toolbar">
        <div className="tm-pack-library-toolbar-actions">
          <button type="button" className="tm-tool-path-browse" onClick={close}>
            <ArrowLeft size={15} />
            {t("packInstaller.spritesBack")}
          </button>
          <button
            type="button"
            className="tm-tool-path-browse"
            onClick={() => void refresh()}
            disabled={refreshing || (sprites === null && error === null)}
          >
            <RefreshCw size={15} />
            {t("packInstaller.libraryRefresh")}
          </button>
        </div>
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

      {status ? (
        <p
          className={status.tone === "error" ? "tm-tool-inline-error" : "tm-tool-section-note"}
          role={status.tone === "error" ? "alert" : "status"}
        >
          {status.text}
        </p>
      ) : null}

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
              value={shownFilter}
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
              packVersion={version}
              tiles={shown}
              viewKey={`${shownFilter}\n${search}`}
              label={t("packInstaller.spritesGridAria", { name: packTitle })}
              onSave={save}
              onOpenMenu={mobileShell ? undefined : openMenu}
            />
          )}
        </>
      )}
      {unreadable.length > 0 ? (
        <p className="tm-tool-section-note" title={unreadable.join("\n")}>
          {t("packInstaller.spritesUnreadable", { count: unreadable.length })}
        </p>
      ) : null}
      {menu ? (
        <OverlayPortal>
          <PackSpriteMenu
            tile={menu.tile}
            anchor={menu.anchor}
            editors={editors}
            preferredId={preferredId}
            onOpenIn={(id) =>
              void openIn(
                menu.tile,
                id,
                id === DEFAULT_IMAGE_APP_ID ? t("packInstaller.openInSystemApp") : appName(id),
              )
            }
            onChooseApp={() => void openInOther(menu.tile)}
            onSave={() => save(menu.tile)}
            onClose={() => setMenu(null)}
          />
        </OverlayPortal>
      ) : null}
    </ToolSection>
  );
}
