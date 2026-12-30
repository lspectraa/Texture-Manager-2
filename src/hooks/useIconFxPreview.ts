import { useEffect, useMemo, useRef, useState } from "react";
import { MASS_FX_PREVIEW_DEBOUNCE_MS, type MassFxOptions } from "../domain/massFx";
import {
  drawIconFx,
  iconFxIconKey,
  type IconFxDrawing,
  type IconFxIcon,
} from "../utils/iconEditorIconFx";

/** Why there is no picture: no engine to ask, or what the engine or the decoder said. */
export type IconFxPreviewProblem = { kind: "appOnly" } | { kind: "failed"; detail: string };

type UseIconFxPreviewArgs = {
  /** `null` while no preview is wanted. */
  icon: IconFxIcon | null;
  options: MassFxOptions;
  onDrawingChange: (drawing: IconFxDrawing | null) => void;
};

/**
 * Draws the style on the icon after every change, once the user pauses. Only the answer to the
 * last question counts, and a picture never outlives the icon it was drawn from. While just the
 * style changes, the last picture stays up until the next one is ready.
 */
export function useIconFxPreview({ icon, options, onDrawingChange }: UseIconFxPreviewArgs) {
  const [isDrawing, setIsDrawing] = useState(false);
  const [problem, setProblem] = useState<IconFxPreviewProblem | null>(null);
  const iconRef = useRef(icon);
  iconRef.current = icon;
  const onDrawingChangeRef = useRef(onDrawingChange);
  onDrawingChangeRef.current = onDrawingChange;
  const iconKey = useMemo(() => (icon ? iconFxIconKey(icon) : null), [icon]);

  useEffect(() => {
    onDrawingChangeRef.current(null);
    setProblem(null);
  }, [iconKey]);

  useEffect(() => {
    if (iconKey === null) {
      setIsDrawing(false);
      return;
    }
    let cancelled = false;
    setIsDrawing(true);
    const finish = (drawing: IconFxDrawing | null, next: IconFxPreviewProblem | null): void => {
      if (cancelled) {
        return;
      }
      onDrawingChangeRef.current(drawing);
      setProblem(next);
      setIsDrawing(false);
    };
    const timer = window.setTimeout(() => {
      if (!iconRef.current) {
        return;
      }
      drawIconFx(iconRef.current, options)
        .then((answer) => {
          if (answer === null) {
            finish(null, { kind: "appOnly" });
          } else if ("error" in answer) {
            finish(null, { kind: "failed", detail: answer.error });
          } else {
            finish(answer.drawing, null);
          }
        })
        .catch((error: unknown) =>
          finish(null, {
            kind: "failed",
            detail: error instanceof Error ? error.message : String(error),
          }),
        );
    }, MASS_FX_PREVIEW_DEBOUNCE_MS);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [iconKey, options]);

  return { isDrawing, problem };
}
