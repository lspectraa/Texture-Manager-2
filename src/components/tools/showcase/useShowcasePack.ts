import { useCallback, useEffect, useRef, useState } from "react";
import type { ShowcaseProgress, ShowcaseSummary } from "../../../domain/showcase";
import { cancelShowcaseScan, closeShowcase, scanShowcasePack } from "../../../services/tauriShowcase";

export type ShowcasePack =
  | { status: "none" }
  | { status: "reading"; progress: ShowcaseProgress | null }
  | { status: "ready"; summary: ShowcaseSummary }
  | { status: "failed"; error: string };

/** Waits for a pause in the typing before a folder is read. */
const TYPING_PAUSE_MS = 250;

/**
 * Keeps the pack at `packDir` open in the engine for as long as the page is there. Its art can
 * take much memory, so the engine lets it go when the page closes and reads it again next time.
 */
export function useShowcasePack(
  packDir: string,
  onRead: (summary: ShowcaseSummary) => void,
): { pack: ShowcasePack; stop: () => void; readAgain: () => void } {
  const dir = packDir.trim();
  const [pack, setPack] = useState<ShowcasePack>({ status: "none" });
  const [attempt, setAttempt] = useState(0);
  const onReadRef = useRef(onRead);
  onReadRef.current = onRead;
  /** The folder the page opened with is read at once. */
  const openedWith = useRef(dir);

  useEffect(() => {
    if (!dir) {
      setPack({ status: "none" });
      void closeShowcase();
      return;
    }
    let current = true;
    setPack({ status: "reading", progress: null });
    const read = async (): Promise<void> => {
      const answer = await scanShowcasePack(dir, (progress) => {
        if (current) {
          setPack({ status: "reading", progress });
        }
      });
      if (!current) {
        return;
      }
      if (answer.ok) {
        onReadRef.current(answer.value);
        setPack({ status: "ready", summary: answer.value });
      } else {
        setPack({ status: "failed", error: answer.error });
      }
    };
    const timer = window.setTimeout(
      () => void read(),
      dir === openedWith.current ? 0 : TYPING_PAUSE_MS,
    );
    openedWith.current = "";
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [dir, attempt]);

  useEffect(() => () => void closeShowcase(), []);

  const stop = useCallback((): void => void cancelShowcaseScan(), []);
  const readAgain = useCallback((): void => setAttempt((count) => count + 1), []);
  return { pack, stop, readAgain };
}
