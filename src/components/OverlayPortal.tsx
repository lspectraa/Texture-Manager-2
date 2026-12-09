import type { ReactNode } from "react";
import { createPortal } from "react-dom";

type OverlayPortalProps = {
  children: ReactNode;
  /** Keep the overlay in place instead (Android shell: no dock, existing layering). */
  inline?: boolean;
};

/**
 * Renders a full-window overlay (modal backdrop, context menu, progress card) at
 * `document.body`.
 *
 * On the PC shell the tool view (`.tm-view-tool`) is its own stacking context under the
 * dock (`.tm-dock`), so an overlay rendered inside a tool panel paints under the dock and
 * the dock stays clickable behind an `aria-modal` dialog. Portaling lifts it to the root
 * stacking context, above the dock.
 */
export function OverlayPortal({ children, inline = false }: OverlayPortalProps) {
  if (inline || typeof document === "undefined") {
    return <>{children}</>;
  }
  return createPortal(children, document.body);
}
