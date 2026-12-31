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
};

export const FxPageContext = createContext<FxPage>({ effectName: "", settle: () => undefined });

export const useFxPage = (): FxPage => useContext(FxPageContext);
