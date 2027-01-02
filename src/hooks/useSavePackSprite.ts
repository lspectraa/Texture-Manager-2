import { useCallback, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { packSpriteFileName, type PackSpriteTile } from "../domain/packSprites";
import { savePackSprite } from "../services/tauriPackSprites";
import { finalizeUserSave, pickUserSaveFile } from "../services/tauriPicker";
import { invokeErrorMessage } from "../utils/invokeErrorMessage";
import { basenameForDisplay, redactAbsolutePathsInText } from "../utils/pathDisplay";

export type SpriteSaveNotice =
  | { tone: "success"; message: string }
  | { tone: "error"; message: string; reason: string };

/** "Save as PNG…" of one sprite: asks for a file and writes it. Cancel leaves no notice. */
export function useSavePackSprite(packDir: string): {
  notice: SpriteSaveNotice | null;
  clearNotice: () => void;
  saveSprite: (tile: PackSpriteTile) => Promise<void>;
} {
  const { t } = useTranslation(["tools", "errors"]);
  const [notice, setNotice] = useState<SpriteSaveNotice | null>(null);
  /** One save dialog at a time. */
  const savingRef = useRef(false);

  const saveSprite = useCallback(
    async (tile: PackSpriteTile): Promise<void> => {
      if (savingRef.current) {
        return;
      }
      savingRef.current = true;
      setNotice(null);
      try {
        const picked = await pickUserSaveFile({
          title: t("packInstaller.spriteSaveDialogTitle"),
          defaultName: packSpriteFileName(tile),
          extensions: ["png"],
          filterName: t("packInstaller.pngFilter"),
        });
        if (!picked) {
          return;
        }
        const saved = await savePackSprite(
          packDir,
          { sheet: tile.sheet, name: tile.name },
          picked.path,
        );
        if (picked.needsCommit) {
          await finalizeUserSave(saved);
        }
        setNotice({
          tone: "success",
          message: t("packInstaller.spriteSaved", { file: basenameForDisplay(saved) }),
        });
      } catch (err: unknown) {
        setNotice({
          tone: "error",
          message: t("errors:packInstaller.saveSpriteFailed"),
          reason: redactAbsolutePathsInText(invokeErrorMessage(err, "")),
        });
      } finally {
        savingRef.current = false;
      }
    },
    [packDir, t],
  );

  const clearNotice = useCallback((): void => setNotice(null), []);

  return { notice, clearNotice, saveSprite };
}
