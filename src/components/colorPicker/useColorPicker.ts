import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type ComponentPropsWithRef,
  type KeyboardEvent,
} from "react";
import { isMobileShell } from "../../utils/platform";
import { useOpenColorPicker } from "./openPicker";

type TriggerProps = Pick<
  ComponentPropsWithRef<"button">,
  | "ref"
  | "type"
  | "disabled"
  | "aria-expanded"
  | "aria-controls"
  | "aria-haspopup"
  | "onClick"
  | "onKeyDown"
>;

/** A key for each trigger: a gradient has one picker and a trigger for every stop. */
type TriggerKey = string | number;

export type ColorPickerControl = {
  open: boolean;
  /** The trigger the picker was opened from. */
  target: TriggerKey;
  triggerProps: (key?: TriggerKey) => TriggerProps;
  inspectorProps: { id: string; focusOnOpen: boolean; target: TriggerKey; onClose: () => void };
  /** Goes on to another colour without closing. */
  retarget: (key: TriggerKey) => void;
  /** Closes and leaves the focus where it is. */
  hide: () => void;
};

/** The open state of a colour picker with what its trigger and its inspector need. */
export function useColorPicker(disabled = false): ColorPickerControl {
  const id = useId();
  const [isOpen, setOpen] = useOpenColorPicker();
  const [target, setTarget] = useState<TriggerKey>("");
  const [focusOnOpen, setFocusOnOpen] = useState(false);
  const triggers = useRef(new Map<TriggerKey, HTMLButtonElement>());
  const open = isOpen && !disabled;

  useEffect(() => {
    if (disabled) {
      setOpen(false);
    }
  }, [disabled, setOpen]);

  const hide = useCallback((): void => setOpen(false), [setOpen]);
  const onClose = useCallback((): void => {
    triggers.current.get(target)?.focus();
    setOpen(false);
  }, [setOpen, target]);

  const triggerProps = (key: TriggerKey = ""): TriggerProps => {
    const expanded = open && target === key;
    const show = (focusInspector: boolean): void => {
      setFocusOnOpen(focusInspector);
      setTarget(key);
      setOpen(true);
    };
    return {
      ref: (node) => {
        if (node) {
          triggers.current.set(key, node);
        } else {
          triggers.current.delete(key);
        }
      },
      type: "button",
      disabled,
      "aria-expanded": expanded,
      "aria-controls": id,
      "aria-haspopup": isMobileShell() ? "dialog" : undefined,
      onClick: () => (expanded ? setOpen(false) : show(false)),
      onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => {
        if (event.key === "ArrowDown") {
          event.preventDefault();
          event.stopPropagation();
          if (expanded) {
            document.getElementById(id)?.querySelector<HTMLElement>("button, [tabindex]")?.focus();
          } else {
            show(true);
          }
        } else if (event.key === "Escape" && expanded) {
          event.preventDefault();
          event.stopPropagation();
          setOpen(false);
        }
      },
    };
  };

  return {
    open,
    target,
    triggerProps,
    inspectorProps: { id, focusOnOpen, target, onClose },
    retarget: setTarget,
    hide,
  };
}
