import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { COPYRIGHT_HOLDER, COPYRIGHT_SYMBOL, COPYRIGHT_YEAR } from "../../../config/appMeta";
import { TOOL_COUNT } from "../../../config/toolNavigation";
import {
  TRAVERSE_ASTRO_MARKUP,
  TRAVERSE_CORNERS_MARKUP,
  TRAVERSE_FRAME_MARKUP,
  TRAVERSE_PATH_D,
  TRAVERSE_SKY_MARKUP,
} from "./toolArt";
import { formatTraversePercent, progressFromMs } from "./traverse";
import type { TraverseState } from "./useTraverse";

/** Product name on the overlay rail (not translated, src/i18n/CONTRIBUTING.md). */
const PRODUCT_NAME = "Texture Manager 2";
/** Decorative GD-flavoured ruler on the right rail (aria-hidden ornament from the mock). */
const RIGHT_RAIL_ORNAMENT =
  "Attempt 01 · Practice · Normal · Orb · Portal · Ground · 0 10 20 30 40 50 60 70 80 90 100";

/**
 * PC Traverse title card (`#fx`, SPEC §7.1): dark glass veil, skewed glass panels,
 * the path line + orb, the Gate astrolabe, "NOW LOADING" tab, destination copy and
 * a percent badge. Purely decorative (aria-hidden); the shell hides behind it.
 */
export function TraverseOverlay({ wipe }: { wipe: TraverseState | null }) {
  const { t } = useTranslation("navigation");
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const root = rootRef.current;
    if (!wipe || !root) {
      return;
    }
    const pctNodes = root.querySelectorAll<HTMLElement>(".tm-fx-pct");
    const start = performance.now();
    let frame = 0;
    const tick = (now: number) => {
      const pct = progressFromMs(now - start);
      root.style.setProperty("--load-p", String(Math.round(pct)));
      const text = formatTraversePercent(pct);
      pctNodes.forEach((node) => {
        node.textContent = text;
      });
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frame);
      root.style.setProperty("--load-p", "0");
      pctNodes.forEach((node) => {
        node.textContent = formatTraversePercent(0);
      });
    };
  }, [wipe]);

  const leftRail = `${PRODUCT_NAME} · ${TOOL_COUNT} ${t("homeScreen.toolsReady")} · Path · Traverse · ${COPYRIGHT_SYMBOL} ${COPYRIGHT_HOLDER} ${COPYRIGHT_YEAR}`;

  return (
    <div
      ref={rootRef}
      className={`tm-fx${wipe ? ` is-on tm-fx-run-${wipe.run % 2}` : ""}`}
      data-tool-acc={wipe?.accent}
      aria-hidden="true"
    >
      {wipe ? (
        <>
          <div className="tm-fx-veil" />
          <i className="tm-fx-panel p1" />
          <i className="tm-fx-panel p2" />
          <i className="tm-fx-panel p3" />
          <svg
            className="tm-fx-sky"
            viewBox="0 0 1440 900"
            preserveAspectRatio="xMidYMid slice"
            dangerouslySetInnerHTML={{ __html: TRAVERSE_SKY_MARKUP }}
          />
          <svg
            className="tm-fx-frame"
            viewBox="0 0 1440 900"
            preserveAspectRatio="none"
            dangerouslySetInnerHTML={{ __html: TRAVERSE_FRAME_MARKUP }}
          />
          <svg
            className="tm-fx-corners"
            viewBox="0 0 1440 900"
            preserveAspectRatio="none"
            dangerouslySetInnerHTML={{ __html: TRAVERSE_CORNERS_MARKUP }}
          />
          <svg className="tm-fx-path" viewBox="0 0 1440 900" preserveAspectRatio="xMidYMid slice">
            <path className="tm-fx-run" d={TRAVERSE_PATH_D} />
            <path className="tm-fx-run-acc" d={TRAVERSE_PATH_D} />
            <circle className="tm-fx-orb" r="7" cx="0" cy="0" />
          </svg>
          <div className="tm-fx-astro" dangerouslySetInnerHTML={{ __html: TRAVERSE_ASTRO_MARKUP }} />
          <div className="tm-fx-tab">
            <i className="tm-fx-orn" />
            <span className="tm-fx-tab-label">{t("traverse.nowLoading")}</span>
            <i className="tm-fx-orn" />
          </div>
          <div className="tm-fx-rail rail-l">{leftRail}</div>
          <div className="tm-fx-rail rail-r">{RIGHT_RAIL_ORNAMENT}</div>
          <div className="tm-fx-copy">
            <span className="tm-fx-kicker">{wipe.kicker.replace("  ", "   ")}</span>
            <div className="tm-fx-name">{wipe.name}</div>
          </div>
          <div className="tm-fx-badge">
            <span className="tm-fx-badge-kicker">{wipe.kicker}</span>
            <span className="tm-fx-badge-name">{wipe.name}</span>
            <span className="tm-fx-badge-prog">
              <b className="tm-fx-pct">000</b>%
            </span>
          </div>
        </>
      ) : null}
    </div>
  );
}
