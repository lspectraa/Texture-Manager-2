import { useCallback, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  FX_LIMITS,
  massFxOptionsWithStyle,
  massFxStyleDoesSomething,
  massFxStyleFits,
  type FxTool,
  type MassFxOptions,
} from "../../../domain/massFx";
import type { MenuFxSavedStyle } from "../../../domain/menuMaker";
import { useMobileBackLayer } from "../../../hooks/useMobileBackLayer";
import type { MenuMakerAnswer } from "../../../services/tauriMenuMaker";
import { isMobileShell } from "../../../utils/platform";
import { MenuMakerDialog } from "../menuMaker/MenuMakerDialog";
import { menuMakerErrorText } from "../menuMaker/messages";
import { SavedStylesPanel } from "../menuMaker/SavedStylesPanel";

type SavedStylesDialogProps = {
  options: MassFxOptions;
  tool: FxTool;
  /** The options with a saved style in them, as the tool can use it. */
  onApply: (options: MassFxOptions) => void;
  onClose: () => void;
};

/**
 * The saved styles in Mass FX and Icon FX: the library of Menu Maker, so a style that is saved in
 * one of the three is there in the others. A style is the effects, the blending options and the
 * global light; the other options of a tool stay as they are when one is applied.
 */
export function SavedStylesDialog({ options, tool, onApply, onClose }: SavedStylesDialogProps) {
  const { t } = useTranslation(["tools", "errors"]);
  const [notice, setNotice] = useState<{ isError: boolean; text: string } | null>(null);
  const mobile = isMobileShell();
  // Android Back closes this window, and not the tool or the sheet below it.
  const close = useMobileBackLayer(mobile, onClose);

  const done = useCallback(
    (answer: MenuMakerAnswer<unknown>): boolean => {
      setNotice(
        answer.ok
          ? null
          : {
              isError: true,
              text: answer.unavailable ? t("massFx.savedStyles.appOnly") : menuMakerErrorText(t, answer.error),
            },
      );
      return answer.ok;
    },
    [t],
  );

  const canSave = massFxStyleDoesSomething(options.style);
  const noteOf = ({ style }: MenuFxSavedStyle): string | null =>
    massFxStyleFits(style, tool)
      ? null
      : t("massFx.savedStyles.lowered", { max: FX_LIMITS[tool].sizePx });

  return (
    <MenuMakerDialog
      name="styles"
      title={t("menuMaker.styles.title")}
      // Menu Maker is not on the phone.
      subtitle={t(mobile ? "massFx.savedStyles.subtitlePhone" : "massFx.savedStyles.subtitle")}
      accent={tool === "massFx" ? "amber" : "cyan"}
      onClose={close}
      overAll
    >
      {notice ? (
        <p
          className={notice.isError ? "tm-tool-inline-error" : "tm-mm-hint"}
          role={notice.isError ? "alert" : "status"}
        >
          {notice.text}
        </p>
      ) : null}
      <SavedStylesPanel
        current={options.style}
        canSave={canSave}
        texts={{
          saveLabel: t("massFx.savedStyles.saveLabel"),
          saveHint: canSave ? t("massFx.savedStyles.saveHint") : t("massFx.savedStyles.saveEmpty"),
          empty: t("massFx.savedStyles.empty"),
          apply: t("massFx.savedStyles.apply"),
        }}
        noteOf={noteOf}
        onApply={(saved) => {
          onApply(massFxOptionsWithStyle(options, saved.style, tool));
          close();
        }}
        done={done}
        onExported={(name) =>
          setNotice({ isError: false, text: t("menuMaker.styles.exported", { name }) })
        }
        withFiles={!mobile}
      />
    </MenuMakerDialog>
  );
}
