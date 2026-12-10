import { useRef, type KeyboardEvent } from "react";

export type SegmentedOption<T extends string = string> = {
  value: T;
  label: string;
  disabled?: boolean;
  title?: string;
};

type SegmentedControlProps<T extends string = string> = {
  value: T;
  options: readonly SegmentedOption<T>[];
  onChange: (value: T) => void;
  "aria-label"?: string;
  disabled?: boolean;
  className?: string;
};

/**
 * Dropdown B — segmented capsule for a few short choices (SPEC §6). A radiogroup:
 * arrow keys move the selection, Tab enters on the checked option.
 */
export function SegmentedControl<T extends string = string>({
  value,
  options,
  onChange,
  "aria-label": ariaLabel,
  disabled = false,
  className,
}: SegmentedControlProps<T>) {
  const rowRef = useRef<HTMLDivElement | null>(null);
  const enabled = options.filter((option) => !option.disabled && !disabled);

  const move = (event: KeyboardEvent<HTMLButtonElement>, dir: 1 | -1) => {
    event.preventDefault();
    const index = enabled.findIndex((option) => option.value === value);
    const next = enabled[(index + dir + enabled.length) % enabled.length];
    if (!next) {
      return;
    }
    onChange(next.value);
    const button = rowRef.current?.querySelector<HTMLButtonElement>(
      `button[data-value="${CSS.escape(next.value)}"]`,
    );
    button?.focus();
  };

  return (
    <div
      ref={rowRef}
      className={`tm-seg-b${className ? ` ${className}` : ""}`}
      role="radiogroup"
      aria-label={ariaLabel}
    >
      {options.map((option) => {
        const on = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={on}
            data-value={option.value}
            className={on ? "is-on" : undefined}
            tabIndex={on ? 0 : -1}
            disabled={disabled || option.disabled}
            title={option.title}
            onClick={() => onChange(option.value)}
            onKeyDown={(event) => {
              if (event.key === "ArrowRight" || event.key === "ArrowDown") {
                move(event, 1);
              } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
                move(event, -1);
              }
            }}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
