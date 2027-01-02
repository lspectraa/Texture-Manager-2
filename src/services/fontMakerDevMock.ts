/**
 * A stand-in for Font Maker's engine in a plain browser, for screenshots and for trying the
 * screen without the desktop app.
 *
 * It exists in development builds only (`import.meta.env.DEV`), only outside the app, and only
 * when the page is opened with `?fontMakerMock`. A release build has none of it: the import below
 * is behind a constant that is `false` there, so the bundler leaves the module out.
 * `fontMakerDevMock.test.ts` keeps that import the only way into the stand-in's folder.
 */
import type { FontMakerGenerateProgress } from "../domain/fontMaker";
import { isTauriRuntime } from "../utils/platform";

export const FONT_MAKER_MOCK_QUERY = "fontMakerMock";

export type FontMakerDevMock = {
  /** The commands `invoke` answers. `font_maker_generate` is `generate`. */
  commands: readonly string[];
  /** Answers a command as the engine would, or throws the engine's message. */
  invoke: (command: string, args?: Record<string, unknown>) => Promise<unknown>;
  /** The run of `font_maker_generate`, with its progress. */
  generate: (
    args: Record<string, unknown>,
    onProgress: (progress: FontMakerGenerateProgress) => void,
  ) => Promise<unknown>;
  /** What the file dialogs answer. */
  pickConfigFile: () => string | null;
  pickFolder: () => string | null;
};

// A constant the bundler folds: in a release build there is no import, so the stand-in is not
// part of the app.
const load: (() => Promise<FontMakerDevMock>) | null = import.meta.env.DEV
  ? () => import("../dev/fontMakerMock").then((module) => module.createFontMakerMock())
  : null;

let loading: Promise<FontMakerDevMock | null> | null = null;

/** The stand-in, or `null`: in the app, in a release build, and without the query flag. */
export function fontMakerDevMock(): Promise<FontMakerDevMock | null> {
  if (load === null || isTauriRuntime() || typeof window === "undefined") {
    return Promise.resolve(null);
  }
  if (!new URLSearchParams(window.location.search).has(FONT_MAKER_MOCK_QUERY)) {
    return Promise.resolve(null);
  }
  loading ??= load();
  return loading;
}
