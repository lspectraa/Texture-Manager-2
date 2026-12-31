import { useCallback, useEffect, useRef } from "react";

/**
 * A function that waits for work in the background: its promise is done as soon as a render with
 * `settled` is on the page. It is also done when the component goes away, so nothing waits forever.
 */
export function useWhenSettled(settled: boolean): () => Promise<void> {
  const settledRef = useRef(settled);
  settledRef.current &&= settled;
  const waitingRef = useRef<(() => void)[]>([]);

  useEffect(() => {
    settledRef.current = settled;
    if (settled) {
      waitingRef.current.splice(0).forEach((done) => done());
    }
  });
  useEffect(
    () => () => {
      settledRef.current = true;
      waitingRef.current.splice(0).forEach((done) => done());
    },
    [],
  );

  return useCallback(
    () =>
      settledRef.current
        ? Promise.resolve()
        : new Promise<void>((resolve) => waitingRef.current.push(resolve)),
    [],
  );
}
