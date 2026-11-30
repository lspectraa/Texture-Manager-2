import type { ButtonHTMLAttributes, ReactNode } from "react";

export type ToolGlassActionButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  children: ReactNode;
  /** `run` is the Button A primary pill; `output` is a ghost pill (pack details). */
  variant?: "run" | "output";
};

/** In-flow primary / secondary tool action (Button A, SPEC §6) on both shells. */
export function ToolGlassActionButton({
  children,
  className = "",
  variant = "run",
  type = "button",
  ...props
}: ToolGlassActionButtonProps) {
  const base = variant === "run" ? "tm-btn tm-btn-primary" : "tm-btn tm-btn-ghost";
  return (
    <button type={type} className={`${base}${className ? ` ${className}` : ""}`} {...props}>
      {children}
    </button>
  );
}
