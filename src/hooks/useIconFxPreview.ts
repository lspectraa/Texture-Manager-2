import { useEffect, useMemo, useRef, useState } from "react";
import { MASS_FX_PREVIEW_BUSY_AFTER_MS, type MassFxOptions } from "../domain/massFx";
import {
  drawIconFx,
  iconFxIconKey,
  type IconFxDrawing,
  type IconFxIcon,
} from "../utils/iconEditorIconFx";
import { useLatestOnly } from "./useLatestOnly";

/** Why there is no picture: no engine to ask, or what the engine or the decoder said. */
export type IconFxPreviewProblem = { kind: "appOnly" } | { kind: "failed"; detail: string };

type UseIconFxPreviewArgs = {
  /** `null` while no preview is wanted. */
  icon: IconFxIcon | null;
  options: MassFxOptions;
  onDrawingChange: (drawing: IconFxDrawing | null) => void;
};

/**
 * Draws the style on the icon after every change, at once. One question is out at a time, and of
 * the changes made while it is, only the last is asked about, so the last picture is always the
 * one of the style that is set. A picture never outlives the icon it was drawn from. While just
 * the style changes, the last picture stays up until the next one is ready.
 *
 * `isDrawing` is true only while one answer takes long.
 */
export function useIconFxPreview({ icon, options, onDrawingChange }: UseIconFxPreviewArgs) {
  const [problem, setProblem] = useState<IconFxPreviewProblem | null>(null);
  const { queue, busy } = useLatestOnly(MASS_FX_PREVIEW_BUSY_AFTER_MS);
  const iconRef = useRef(icon);
  iconRef.current = icon;
  const onDrawingChangeRef = useRef(onDrawingChange);
  onDrawingChangeRef.current = onDrawingChange;
  const iconKey = useMemo(() => (icon ? iconFxIconKey(icon) : null), [icon]);
  const iconKeyRef = useRef(iconKey);
  iconKeyRef.current = iconKey;

  useEffect(() => {
    onDrawingChangeRef.current(null);
    setProblem(null);
  }, [iconKey]);

  useEffect(() => {
    if (iconKey === null) {
      queue.drop();
      return;
    }
    queue.ask(async () => {
      const asked = iconRef.current;
      // The icon can have changed while this question waited for the one before it.
      if (!asked || iconKeyRef.current !== iconKey) {
        return;
      }
      let drawing: IconFxDrawing | null = null;
      let next: IconFxPreviewProblem | null = null;
      try {
        const answer = await drawIconFx(asked, options);
        if (answer === null) {
          next = { kind: "appOnly" };
        } else if ("error" in answer) {
          next = { kind: "failed", detail: answer.error };
        } else {
          drawing = answer.drawing;
        }
      } catch (error: unknown) {
        next = { kind: "failed", detail: error instanceof Error ? error.message : String(error) };
      }
      if (iconKeyRef.current !== iconKey) {
        return;
      }
      onDrawingChangeRef.current(drawing);
      setProblem(next);
    });
  }, [iconKey, options, queue]);

  return { isDrawing: busy, problem };
}
