import type { MenuMakerProject } from "../domain/menuMaker";
import { saveMenuMakerProject } from "./tauriMenuMaker";

/** The id of the menu that was open last, to open it again. */
export const MENU_MAKER_LAST_PROJECT_KEY = "texture-manager:menu-maker:last-project:v1";

export const readLastMenuMakerProject = (): string | null => {
  try {
    return window.localStorage.getItem(MENU_MAKER_LAST_PROJECT_KEY);
  } catch {
    return null;
  }
};

export const storeLastMenuMakerProject = (id: string | null): void => {
  try {
    if (id) {
      window.localStorage.setItem(MENU_MAKER_LAST_PROJECT_KEY, id);
    } else {
      window.localStorage.removeItem(MENU_MAKER_LAST_PROJECT_KEY);
    }
  } catch {
    // Without storage the menu is chosen again next time.
  }
};

/** Writes the open menu to disk. It is the one to open the next time. */
export async function saveOpenMenuMakerProject(project: MenuMakerProject): ReturnType<typeof saveMenuMakerProject> {
  const answer = await saveMenuMakerProject("project", project);
  if (answer.ok) {
    storeLastMenuMakerProject(project.id);
  }
  return answer;
}
