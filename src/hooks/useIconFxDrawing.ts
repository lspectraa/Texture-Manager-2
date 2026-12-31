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
export type IconFxProblem = { kind: "appOnly" } | { kind: "failed"; detail: string };

type UseIconFxDrawingArgs = {
  /** `null` while the icon has no effects. */
  icon: IconFxIcon | null;
  options: MassFxOptions;
  /** Another object once a new step is made, undone or redone. A drag stays the same step. */
  step: unknown;
  onDrawingChange: (drawing: IconFxDrawing | null) => void;
};

/**
 * Draws the style on the icon in the background after every change. One question is out at a time,
 * and of the changes made while it is, only the last is asked about, so the last picture is always
 * the one of the style that is set.
 *
 * An answer counts only for the icon it was asked about, and only while the style is still the one
 * that was asked about or that change is still going on (a slider that is dragged gets a picture
 * per answer). After an undo, a redo, a reset or another change, an older answer is dropped.
 */
export function useIconFxDrawing({ icon, options, step, onDrawingChange }: UseIconFxDrawingArgs) {
  const [answer, setAnswer] = useState<{
    iconKey: string;
    options: MassFxOptions;
    problem: IconFxProblem | null;
  } | null>(null);
  const { queue, busy } = useLatestOnly(MASS_FX_PREVIEW_BUSY_AFTER_MS);
  const iconKey = useMemo(() => (icon ? iconFxIconKey(icon) : null), [icon]);
  const wantedRef = useRef({ icon, iconKey, options, step });
  wantedRef.current = { icon, iconKey, options, step };
  const onDrawingChangeRef = useRef(onDrawingChange);
  onDrawingChangeRef.current = onDrawingChange;

  useEffect(() => {
    if (iconKey === null) {
      queue.drop();
      onDrawingChangeRef.current(null);
      setAnswer(null);
      return;
    }
    const { step: askedIn } = wantedRef.current;
    queue.ask(async () => {
      const asked = wantedRef.current;
      // The icon can have changed while this question waited for the one before it.
      if (!asked.icon || asked.iconKey !== iconKey) {
        return;
      }
      let drawing: IconFxDrawing | null = null;
      let problem: IconFxProblem | null = null;
      try {
        const result = await drawIconFx(asked.icon, options);
        if (result === null) {
          problem = { kind: "appOnly" };
        } else if ("error" in result) {
          problem = { kind: "failed", detail: result.error };
        } else {
          drawing = result.drawing;
        }
      } catch (error: unknown) {
        problem = { kind: "failed", detail: error instanceof Error ? error.message : String(error) };
      }
      const wanted = wantedRef.current;
      if (wanted.iconKey !== iconKey || (wanted.options !== options && wanted.step !== askedIn)) {
        return;
      }
      onDrawingChangeRef.current(drawing);
      setAnswer({ iconKey, options, problem });
    });
  }, [iconKey, options, queue]);

  return {
    /** True only while one answer takes long. */
    isDrawing: busy,
    /** What went wrong the last time. */
    problem: answer?.problem ?? null,
    /** The last answer is about this icon with this style. */
    isCurrent: iconKey === null || (answer?.iconKey === iconKey && answer.options === options),
  };
}
