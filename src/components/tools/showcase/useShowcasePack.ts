import { useCallback, useEffect, useRef, useState } from "react";
import type { ShowcaseProgress, ShowcaseSummary } from "../../../domain/showcase";
import { SHOWCASE_CANCELLED, closeShowcase, scanShowcasePack } from "../../../services/tauriShowcase";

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
  /** Gives up the read that is waiting for a pause or running. */
  const giveUp = useRef((): void => undefined);

  useEffect(() => {
    if (!dir) {
      setPack({ status: "none" });
      void closeShowcase();
      return;
    }
    const reading = new AbortController();
    const { signal } = reading;
    setPack({ status: "reading", progress: null });
    const read = async (): Promise<void> => {
      const answer = await scanShowcasePack(
        dir,
        (progress) => {
          if (!signal.aborted) {
            setPack({ status: "reading", progress });
          }
        },
        signal,
      );
      if (signal.aborted) {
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
    giveUp.current = () => {
      window.clearTimeout(timer);
      reading.abort();
    };
    return giveUp.current;
  }, [dir, attempt]);

  useEffect(() => () => void closeShowcase(), []);

  const stop = useCallback((): void => {
    giveUp.current();
    // Also the pack before this one, which is still open when nothing was read yet.
    void closeShowcase();
    setPack({ status: "failed", error: SHOWCASE_CANCELLED });
  }, []);
  const readAgain = useCallback((): void => setAttempt((count) => count + 1), []);
  return { pack, stop, readAgain };
}
