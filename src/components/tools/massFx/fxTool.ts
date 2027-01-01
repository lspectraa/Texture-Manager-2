import { createContext, useContext } from "react";
import type { FxTool } from "../../../domain/massFx";

/** The tool the controls of a layer style are shown in. Mass FX unless an editor says otherwise. */
export const FxToolContext = createContext<FxTool>("massFx");

export const useFxTool = (): FxTool => useContext(FxToolContext);

type FxPage = {
  /** The effect whose page is open, for the title of its colour picker. */
  effectName: string;
  /** Ends the undo step that is open: the change was made in one go, or the drag is over. */
  settle: () => void;
  /**
   * The word for "these differ", where one page stands for several layers (Menu Maker). The global
   * light can then have a part that is not a number: the one the layers do not share.
   */
  mixed?: string;
};

/** What a slider of the global light shows instead of a number, for a part that is not one. */
export const lightMixed = (part: number, page: { mixed?: string }): string | undefined =>
  Number.isNaN(part) ? page.mixed : undefined;

export const FxPageContext = createContext<FxPage>({ effectName: "", settle: () => undefined });

export const useFxPage = (): FxPage => useContext(FxPageContext);
