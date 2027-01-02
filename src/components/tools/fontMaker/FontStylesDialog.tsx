import { useTranslation } from "react-i18next";
import { defaultMassFxOptions } from "../../../domain/massFx";
import { SavedStylesDialog } from "../massFx/SavedStylesDialog";
import { useFontMaker } from "./studio";

/**
 * The saved styles, for the effects of the font being edited. It is the window Mass FX and Icon
 * FX show, over the one library the app has (`{game files}/menu-maker/styles`): a style saved here
 * is there in Mass FX, Icon FX and Menu Maker, and theirs are here.
 *
 * Applying a style copies it into this font as one undo step. The other fonts of the session stay
 * as they are, and so do this font's own settings that are not effects: the font of the computer,
 * the size, the letter color, the spacing and the sample text.
 */
export function FontStylesDialog() {
  const { t } = useTranslation("tools");
  const studio = useFontMaker();
  const { entry } = studio;
  if (!entry) {
    return null;
  }
  return (
    <SavedStylesDialog
      // A font's effects are a style of Mass FX with the limits of Mass FX, so a saved style is
      // taken as it is and none of its values is lowered.
      options={{ ...defaultMassFxOptions(), style: entry.style }}
      tool="massFx"
      accent="cyan"
      subtitle={t("fontMaker.effects.stylesSubtitle", { slot: entry.slot })}
      onApply={(next) => studio.edit({ style: next.style })}
      onClose={studio.closeDialog}
    />
  );
}
