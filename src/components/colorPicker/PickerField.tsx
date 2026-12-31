import { useRef, useState, type KeyboardEvent } from "react";

type PickerFieldProps = {
  label: string;
  /** The value as the field shows it when nobody types in it. */
  shown: string;
  className: string;
  numeric?: boolean;
  /** Takes over what was typed. Anything that makes no sense is dropped, and `shown` is back. */
  onEnter: (text: string) => void;
  /** Up and Down in a number field. */
  onStep?: (steps: number) => void;
  onStepEnd?: () => void;
};

/** A field that takes over what is typed on Enter or when it is left. Escape drops it. */
export function PickerField({
  label,
  shown,
  className,
  numeric = false,
  onEnter,
  onStep,
  onStepEnd,
}: PickerFieldProps) {
  const [draft, setDraft] = useState<string | null>(null);
  // Escape closes the picker in the same event, before the state is there for the blur to see.
  const typed = useRef<string | null>(null);
  const type = (text: string | null): void => {
    typed.current = text;
    setDraft(text);
  };
  const enter = (): void => {
    const text = typed.current;
    type(null);
    if (text !== null) {
      onEnter(text);
    }
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === "Enter") {
      event.preventDefault();
      enter();
    } else if (event.key === "Escape") {
      type(null);
    } else if (onStep && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
      event.preventDefault();
      event.stopPropagation();
      enter();
      onStep((event.key === "ArrowUp" ? 1 : -1) * (event.shiftKey ? 10 : 1));
    }
  };
  return (
    <input
      type="text"
      className={className}
      value={draft ?? shown}
      aria-label={label}
      inputMode={numeric ? "decimal" : "text"}
      autoCapitalize="off"
      autoComplete="off"
      autoCorrect="off"
      spellCheck={false}
      onFocus={(event) => event.currentTarget.select()}
      onChange={(event) => type(event.currentTarget.value)}
      onKeyDown={onKeyDown}
      onKeyUp={onStepEnd}
      onBlur={enter}
    />
  );
}

/** The number in a text such as "25°", "90 %" or "0,5", or null. */
export function parseChannel(text: string): number | null {
  const value = Number.parseFloat(text.trim().replace(",", "."));
  return Number.isFinite(value) ? value : null;
}
