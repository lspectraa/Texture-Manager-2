import { useRef, type KeyboardEvent, type ReactNode } from "react";

export type TabsBOption<T extends string = string> = {
  value: T;
  label: ReactNode;
  disabled?: boolean;
};

type TabsBProps<T extends string = string> = {
  value: T;
  options: readonly TabsBOption<T>[];
  onChange: (value: T) => void;
  "aria-label"?: string;
  className?: string;
  /** id prefix: tab buttons get `${idBase}-tab-${value}`, panels can use `${idBase}-panel-${value}`. */
  idBase?: string;
};

/** Tabs B — segmented pill (SPEC §6, PC shell). Arrow keys move between tabs. */
export function TabsB<T extends string = string>({
  value,
  options,
  onChange,
  "aria-label": ariaLabel,
  className,
  idBase,
}: TabsBProps<T>) {
  const rowRef = useRef<HTMLDivElement | null>(null);
  const enabled = options.filter((option) => !option.disabled);

  const move = (event: KeyboardEvent<HTMLButtonElement>, dir: 1 | -1) => {
    event.preventDefault();
    const index = enabled.findIndex((option) => option.value === value);
    const next = enabled[(index + dir + enabled.length) % enabled.length];
    if (!next) return;
    onChange(next.value);
    rowRef.current
      ?.querySelector<HTMLButtonElement>(`button[data-value="${CSS.escape(next.value)}"]`)
      ?.focus();
  };

  return (
    <div
      ref={rowRef}
      className={`tm-tabs${className ? ` ${className}` : ""}`}
      role="tablist"
      aria-label={ariaLabel}
    >
      {options.map((option) => {
        const on = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            role="tab"
            id={idBase ? `${idBase}-tab-${option.value}` : undefined}
            aria-controls={idBase ? `${idBase}-panel-${option.value}` : undefined}
            aria-selected={on}
            tabIndex={on ? 0 : -1}
            data-value={option.value}
            disabled={option.disabled}
            className={`tm-tab${on ? " is-on" : ""}`}
            onClick={() => onChange(option.value)}
            onKeyDown={(event) => {
              if (event.key === "ArrowRight") move(event, 1);
              else if (event.key === "ArrowLeft") move(event, -1);
            }}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
