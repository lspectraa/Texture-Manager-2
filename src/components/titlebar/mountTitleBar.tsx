import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import {
  TITLEBAR_ROOT_ID,
  applyTitleBarDataset,
  currentTitleBarPlatform,
  type TitleBarPlatform,
} from "../../utils/titlebar";
import { TitleBar } from "./TitleBar";

/**
 * Mounts the custom title bar (tm2-003) in its own React root, ahead of `#root`.
 *
 * Windows and Linux windows have no native decorations, so the bar has to exist from the first frame:
 * during boot, onboarding, and even when the app fails to start or crashes while rendering.
 * Returns the platform it mounted for, or null when this runtime draws no bar (Android, plain browser).
 */
export function mountTitleBar(
  platform: TitleBarPlatform | null = currentTitleBarPlatform(),
): TitleBarPlatform | null {
  applyTitleBarDataset(platform);
  if (!platform) {
    return null;
  }
  let host = document.getElementById(TITLEBAR_ROOT_ID);
  if (!host) {
    host = document.createElement("div");
    host.id = TITLEBAR_ROOT_ID;
    document.body.prepend(host);
  }
  createRoot(host).render(
    <StrictMode>
      <TitleBar platform={platform} />
    </StrictMode>,
  );
  return platform;
}
