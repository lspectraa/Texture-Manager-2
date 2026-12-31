import { useEffect, useMemo, useSyncExternalStore } from "react";
import { massFxCustomPatternIds, type MassFxOptions, type MassFxStyle } from "../domain/massFx";
import {
  addCustomPattern,
  listCustomPatterns,
  removeCustomPattern,
  type CustomPattern,
} from "../services/tauriCustomPatterns";

/**
 * The patterns the user added, as the engine listed them last. Mass FX and Icon FX share them, so
 * one that is added in one tool is there in the other. `null` until the engine has answered.
 */
let library: readonly CustomPattern[] | null = null;
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
const currentLibrary = (): readonly CustomPattern[] | null => library;

const setLibrary = (next: readonly CustomPattern[]): void => {
  library = next;
  listeners.forEach((listener) => listener());
};

const load = (): Promise<void> => {
  loading ??= listCustomPatterns().then((answer) => {
    if (answer && "patterns" in answer) {
      setLibrary(answer.patterns);
    } else {
      // No engine, or it could not say: the next control that needs them asks again.
      loading = null;
    }
  });
  return loading;
};

/** Adds the picture at `sourcePath` and answers with the pattern it is. */
export const addToCustomPatterns = async (
  sourcePath: string,
): Promise<{ pattern: CustomPattern } | { error: string }> => {
  await load();
  const answer = await addCustomPattern(sourcePath);
  if ("pattern" in answer) {
    const { pattern } = answer;
    const known = library ?? [];
    if (!known.some(({ id }) => id === pattern.id)) {
      setLibrary([...known, pattern]);
    }
  }
  return answer;
};

export const removeFromCustomPatterns = async (id: string): Promise<{ error: string } | null> => {
  await load();
  const problem = await removeCustomPattern(id);
  if (problem === null) {
    setLibrary((library ?? []).filter((pattern) => pattern.id !== id));
  }
  return problem;
};

/**
 * The patterns the user added, or `null` while they are not known. The engine reads every one of
 * them to list them, so it is asked only when a control has a use for them (`wanted`).
 */
export function useCustomPatterns(wanted = true): readonly CustomPattern[] | null {
  const patterns = useSyncExternalStore(subscribe, currentLibrary);
  useEffect(() => {
    if (wanted) {
      void load();
    }
  }, [wanted]);
  return patterns;
}

/** The ids of the custom patterns that the style draws with and the user has removed. */
export function useMissingPatterns(style: MassFxStyle): readonly string[] {
  const used = useMemo(() => massFxCustomPatternIds(style), [style]);
  const patterns = useCustomPatterns(used.length > 0);
  return useMemo(
    () =>
      patterns === null ? [] : used.filter((id) => !patterns.some((pattern) => pattern.id === id)),
    [patterns, used],
  );
}

/**
 * `options` for a picture of them. They are another object once a custom pattern they use is
 * removed or added again: what they look like has changed then, though no value of them has.
 */
export function useDrawnOptions(options: MassFxOptions): MassFxOptions {
  const missing = useMissingPatterns(options.style).join();
  return useMemo(() => (missing === "" ? options : { ...options }), [missing, options]);
}
