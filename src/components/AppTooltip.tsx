import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import {
  placeAppTooltip,
  type AppTooltipPlacement,
  type TooltipCoords,
} from "./appTooltipPlace";

export type { AppTooltipPlacement };

type AppTooltipProps = {
  label: string;
  /** Optional keyboard shortcut shown as a kbd badge in the tooltip. */
  shortcut?: string;
  children: ReactNode;
  className?: string;
  placement?: AppTooltipPlacement;
};

export function AppTooltip({
  label,
  shortcut,
  children,
  className,
  placement = "bottom",
}: AppTooltipProps) {
  const anchorRef = useRef<HTMLSpanElement>(null);
  const popupRef = useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = useState(false);
  const [placed, setPlaced] = useState(false);
  const [coords, setCoords] = useState<TooltipCoords>({
    top: 0,
    left: 0,
    arrow: 50,
    side: placement,
  });

  const updatePosition = useCallback(() => {
    const anchor = anchorRef.current;
    const popup = popupRef.current;
    if (!anchor || !popup) {
      return;
    }
    const popupWidth = popup.offsetWidth;
    const popupHeight = popup.offsetHeight;
    if (popupWidth <= 0 || popupHeight <= 0) {
      return;
    }
    setCoords(placeAppTooltip(anchor.getBoundingClientRect(), popupWidth, popupHeight, placement));
  }, [placement]);

  const showTip = useCallback(() => {
    if (!label) {
      return;
    }
    setVisible(true);
  }, [label]);

  const hideTip = useCallback(() => {
    setVisible(false);
    setPlaced(false);
  }, []);

  useLayoutEffect(() => {
    if (!visible) {
      return;
    }
    updatePosition();
    setPlaced(true);
  }, [label, shortcut, updatePosition, visible]);

  useEffect(() => {
    if (!visible) {
      return;
    }
    const syncPosition = (): void => {
      updatePosition();
    };
    window.addEventListener("scroll", syncPosition, true);
    window.addEventListener("resize", syncPosition);
    window.visualViewport?.addEventListener("resize", syncPosition);
    window.visualViewport?.addEventListener("scroll", syncPosition);
    return () => {
      window.removeEventListener("scroll", syncPosition, true);
      window.removeEventListener("resize", syncPosition);
      window.visualViewport?.removeEventListener("resize", syncPosition);
      window.visualViewport?.removeEventListener("scroll", syncPosition);
    };
  }, [updatePosition, visible]);

  const popupStyle: CSSProperties = {
    top: coords.top,
    left: coords.left,
    visibility: placed ? "visible" : "hidden",
    ["--tm-tooltip-arrow" as string]: `${coords.arrow}px`,
  };

  return (
    <>
      <span
        ref={anchorRef}
        className={`tm-app-tooltip${className ? ` ${className}` : ""}`}
        onMouseEnter={showTip}
        onMouseLeave={hideTip}
        onFocusCapture={showTip}
        onBlurCapture={(event) => {
          const nextTarget = event.relatedTarget;
          if (nextTarget instanceof Node && event.currentTarget.contains(nextTarget)) {
            return;
          }
          hideTip();
        }}
      >
        {children}
      </span>
      {visible &&
        label &&
        typeof document !== "undefined" &&
        createPortal(
          <span
            ref={popupRef}
            className={`tm-app-tooltip-popup tm-app-tooltip-popup--${coords.side}${
              shortcut ? " tm-app-tooltip-popup--with-shortcut" : ""
            }`}
            role="tooltip"
            style={popupStyle}
          >
            <span className="tm-app-tooltip-label">{label}</span>
            {shortcut ? (
              <kbd className="tm-app-tooltip-shortcut">{shortcut}</kbd>
            ) : null}
          </span>,
          document.body,
        )}
    </>
  );
}
