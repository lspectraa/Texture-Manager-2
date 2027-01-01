/**
 * A stand-in for Menu Maker's engine in a plain browser, for screenshots and for trying the
 * screen without the desktop app.
 *
 * It exists in development builds only (`import.meta.env.DEV`), only outside the app, and only
 * when the page is opened with `?menuMakerMock`. A release build has none of it: the import below
 * is behind a constant that is `false` there, so the bundler leaves the module out.
 * `menuMakerDevMock.test.ts` keeps that import the only way into `src/dev/`.
 */
import type { MenuMakerGenerateProgress } from "../domain/menuMaker";
import { isTauriRuntime } from "../utils/platform";

export const MENU_MAKER_MOCK_QUERY = "menuMakerMock";

export type MenuMakerDevMock = {
  /** The commands `invoke` answers. `menu_maker_generate` is `generate`. */
  commands: readonly string[];
  /** Answers a command as the engine would, or throws the engine's message. */
  invoke: (command: string, args?: Record<string, unknown>) => Promise<unknown>;
  /** The run of `menu_maker_generate`, with its progress. */
  generate: (
    args: Record<string, unknown>,
    onProgress: (progress: MenuMakerGenerateProgress) => void,
  ) => Promise<unknown>;
  /** What the file dialogs answer. */
  pickFiles: (kind: "picture" | "style") => string[];
  pickFolder: () => string | null;
  pickSaveFile: (defaultName: string) => string | null;
};

// A constant the bundler folds: in a release build there is no import, so the stand-in and the
// files it reads are not part of the app.
const load: (() => Promise<MenuMakerDevMock>) | null = import.meta.env.DEV
  ? () => import("../dev/menuMakerMock").then((module) => module.createMenuMakerMock())
  : null;

let loading: Promise<MenuMakerDevMock | null> | null = null;

/** The stand-in, or `null`: in the app, in a release build, and without the query flag. */
export function menuMakerDevMock(): Promise<MenuMakerDevMock | null> {
  if (load === null || isTauriRuntime() || typeof window === "undefined") {
    return Promise.resolve(null);
  }
  if (!new URLSearchParams(window.location.search).has(MENU_MAKER_MOCK_QUERY)) {
    return Promise.resolve(null);
  }
  loading ??= load();
  return loading;
}
