import { useTranslation } from "react-i18next";
import type { MenuFxSavedStyle } from "../../../domain/menuMaker";
import {
  menuFxBlending,
  menuFxGlobalLight,
  menuFxRows,
  menuFxStyleOfRows,
} from "../../../domain/menuMakerScopes";
import { menuFxStackOfStyle } from "../../../services/tauriMenuMaker";
import { MenuMakerDialog, scopeTitle } from "./parts";
import { SavedStylesPanel } from "./SavedStylesPanel";
import { useMenuMaker } from "./studio";

/**
 * Saved Menu FX styles: named sets of effects in Menu Maker's own folder. A style is applied to
 * the part on screen (the template or the symbol) at the scope on screen, the effects there are
 * saved as a style, and styles go to and come from `.json` files.
 */
export function StylesDialog() {
  const { t } = useTranslation("tools");
  const studio = useMenuMaker();
  const { project, builtIn, scope, members, editState, fxTarget } = studio;

  if (!project || !builtIn) {
    return null;
  }
  const input = { project, scope, state: editState, target: fxTarget, members };
  const rows = menuFxRows(input);
  const groupNameOf = (id: string): string => project.groups.find((group) => group.id === id)?.name ?? id;
  const target = t(`menuMaker.menuFx.targets.${fxTarget}`);
  const where = scopeTitle(t, builtIn, scope, groupNameOf);
  const current = menuFxStyleOfRows(rows, menuFxBlending(input).value, menuFxGlobalLight(input).value);
  const hasEffects = current.effects.length > 0;

  const apply = async (style: MenuFxSavedStyle): Promise<void> => {
    // Effects the weaker scopes give and the style does not have are set to none here. Of
    // several buttons that differ, one that gets the effect is enough.
    const inherited = rows
      .filter(
        ({ provenance }) =>
          provenance.mixed || (provenance.local.kind === "inherit" && provenance.value !== null),
      )
      .map((row) => row.slot);
    const stack = studio.take(await menuFxStackOfStyle(style.style, inherited));
    if (stack) {
      studio.edit(["menuFx", fxTarget], stack);
      studio.closeDialog();
    }
  };

  return (
    <MenuMakerDialog
      name="styles"
      title={t("menuMaker.styles.title")}
      subtitle={t("menuMaker.styles.subtitle", { target, scope: where })}
      onClose={studio.closeDialog}
    >
      <SavedStylesPanel
        current={current}
        canSave={hasEffects}
        texts={{
          saveLabel: t("menuMaker.styles.saveLabel", { target }),
          saveHint: hasEffects
            ? t("menuMaker.styles.saveHint", { count: current.effects.length })
            : t("menuMaker.styles.saveEmpty"),
          empty: t("menuMaker.styles.empty"),
          apply: t("menuMaker.styles.apply", { target }),
        }}
        onApply={apply}
        done={studio.done}
        onExported={(name) =>
          studio.setNotice({ tone: "info", text: t("menuMaker.styles.exported", { name }) })
        }
      />
    </MenuMakerDialog>
  );
}
