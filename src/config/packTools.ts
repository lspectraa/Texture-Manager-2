import type { PackBackupTool } from "../domain/settings";
import { isToolUnavailableOnMobile, type AppToolId } from "./toolNavigation";

export type PackTool = {
  id: AppToolId;
  /** The tool's choice in the pack backup settings. `null`: it never changes the pack's files. */
  backup: PackBackupTool | null;
};

/**
 * The tools that read a whole pack folder, in the order of the navigation. All but Showcase
 * write to an output folder. "Send to tool" in the library offers these.
 *
 * Not here: Icon Editor and Particle Editor open one file, Menu Maker builds from its own menus,
 * and the Pack Installer is the library itself.
 */
export const PACK_TOOLS: readonly PackTool[] = [
  { id: "glowMaker", backup: "glowMaker" },
  { id: "geodeButtons", backup: "geodeButtons" },
  { id: "menuRecolor", backup: "menuRecolor" },
  { id: "splitter", backup: null },
  { id: "merger", backup: "merger" },
  { id: "porter", backup: "porterSplitter" },
  { id: "upscaler", backup: "upscaler" },
  { id: "randomizer", backup: "randomizer" },
  { id: "massFx", backup: "massFx" },
  { id: "audio", backup: "audio" },
  { id: "convertToNewVersion", backup: "convertToNewVersion" },
  // It reads the pack and has no output folder: its picture is saved where the user says.
  { id: "showcase", backup: null },
];

export function packToolsFor(mobileShell: boolean): readonly PackTool[] {
  return mobileShell ? PACK_TOOLS.filter((tool) => !isToolUnavailableOnMobile(tool.id)) : PACK_TOOLS;
}

export function packToolOfBackup(backup: PackBackupTool): AppToolId {
  // Every backup choice belongs to a tool of the list; a test checks it.
  return PACK_TOOLS.find((tool) => tool.backup === backup)?.id ?? "porter";
}
