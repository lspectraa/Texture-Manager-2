import { createContext, useContext } from "react";
import type { FxTool } from "../../../domain/massFx";

/** The tool the controls of a layer style are shown in. Mass FX unless an editor says otherwise. */
export const FxToolContext = createContext<FxTool>("massFx");

export const useFxTool = (): FxTool => useContext(FxToolContext);
