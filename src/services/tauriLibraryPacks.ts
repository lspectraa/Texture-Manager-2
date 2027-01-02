import { invoke } from "@tauri-apps/api/core";
import { isTauriRuntime } from "./tauriOperations";

/** Path of the library pack that `dir` is, or that it is a folder of. */
export const libraryPackOfFolder = async (dir: string): Promise<string | null> => {
  if (!isTauriRuntime() || !dir.trim()) {
    return null;
  }
  return invoke<string | null>("library_pack_of_folder", { dir });
};
