import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { placeAppTooltip, type TooltipCoords } from "./appTooltipPlace";

const TIP_ATTR = "data-tm-tip";

function rememberTitle(element: Element): void {
  const title = element.getAttribute("title");
  if (title == null) {
    return;
  }
  const text = title.trim();
  if (text) {
    if (element.getAttribute(TIP_ATTR) !== text) {
      element.setAttribute(TIP_ATTR, text);
    }
    if (!element.hasAttribute("aria-description") || element.getAttribute("data-tm-tip-described") === "1") {
      element.setAttribute("aria-description", text);
      element.setAttribute("data-tm-tip-described", "1");
    }
  }
  element.removeAttribute("title");
}

function adoptTitles(root: ParentNode): void {
  if (root instanceof Element && root.hasAttribute("title")) {
    rememberTitle(root);
  }
  if (!(root instanceof Element || root instanceof Document || root instanceof DocumentFragment)) {
    return;
  }
  root.querySelectorAll("[title]").forEach(rememberTitle);
}

function tipElementFrom(target: EventTarget | null): Element | null {
  if (!(target instanceof Element)) {
    return null;
  }
  const element = target.closest(`[title], [${TIP_ATTR}]`);
  if (!element || element.closest(".tm-app-tooltip")) {
    return null;
  }
  if (element.hasAttribute("title")) {
    rememberTitle(element);
  }
  const text = element.getAttribute(TIP_ATTR)?.trim();
  if (!text) {
    return null;
  }
  return element;
}

/**
 * Replaces the browser's native `title` tooltip with the app tooltip chrome.
 * `title` is moved to `data-tm-tip` so stock tooltips never appear, including
 * ones React sets later. Controls already wrapped in `AppTooltip` keep that
 * popup and do not get a second one.
 */
export function NativeTitleTooltipHost() {
  const popupRef = useRef<HTMLSpanElement>(null);
  const anchorRef = useRef<Element | null>(null);
  const [label, setLabel] = useState<string | null>(null);
  const [placed, setPlaced] = useState(false);
  const [coords, setCoords] = useState<TooltipCoords>({
    top: 0,
    left: 0,
    arrow: 50,
    side: "bottom",
  });

  useEffect(() => {
    adoptTitles(document);
    const observer = new MutationObserver((records) => {
      for (const record of records) {
        if (record.type === "attributes" && record.target instanceof Element) {
          rememberTitle(record.target);
          continue;
        }
        record.addedNodes.forEach((node) => {
          if (node instanceof Element) {
            adoptTitles(node);
          }
        });
      }
    });
    observer.observe(document.documentElement, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["title"],
    });
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const hide = (): void => {
      anchorRef.current = null;
      setLabel(null);
      setPlaced(false);
    };

    const show = (element: Element): void => {
      const text = element.getAttribute(TIP_ATTR)?.trim();
      if (!text) {
        hide();
        return;
      }
      if (anchorRef.current === element) {
        return;
      }
      anchorRef.current = element;
      setPlaced(false);
      setLabel(text);
    };

    const onOver = (event: Event): void => {
      const element = tipElementFrom(event.target);
      if (!element) {
        if (anchorRef.current && event.target instanceof Node && !anchorRef.current.contains(event.target)) {
          hide();
        }
        return;
      }
      show(element);
    };

    const onOut = (event: PointerEvent): void => {
      const anchor = anchorRef.current;
      if (!anchor || !(event.target instanceof Node) || !anchor.contains(event.target)) {
        return;
      }
      const next = event.relatedTarget;
      if (next instanceof Node && anchor.contains(next)) {
        return;
      }
      hide();
    };

    const onFocusOut = (event: FocusEvent): void => {
      const anchor = anchorRef.current;
      if (!anchor) {
        return;
      }
      const next = event.relatedTarget;
      if (next instanceof Node && anchor.contains(next)) {
        return;
      }
      hide();
    };

    document.addEventListener("pointerover", onOver, true);
    document.addEventListener("focusin", onOver, true);
    document.addEventListener("pointerout", onOut, true);
    document.addEventListener("focusout", onFocusOut, true);
    document.addEventListener("scroll", hide, true);
    window.addEventListener("blur", hide);
    return () => {
      document.removeEventListener("pointerover", onOver, true);
      document.removeEventListener("focusin", onOver, true);
      document.removeEventListener("pointerout", onOut, true);
      document.removeEventListener("focusout", onFocusOut, true);
      document.removeEventListener("scroll", hide, true);
      window.removeEventListener("blur", hide);
    };
  }, []);

  useLayoutEffect(() => {
    const anchor = anchorRef.current;
    const popup = popupRef.current;
    if (!label || !anchor || !popup) {
      return;
    }
    const popupWidth = popup.offsetWidth;
    const popupHeight = popup.offsetHeight;
    if (popupWidth <= 0 || popupHeight <= 0) {
      return;
    }
    setCoords(placeAppTooltip(anchor.getBoundingClientRect(), popupWidth, popupHeight, "bottom"));
    setPlaced(true);
  }, [label]);

  if (!label || typeof document === "undefined") {
    return null;
  }

  const popupStyle: CSSProperties = {
    top: coords.top,
    left: coords.left,
    visibility: placed ? "visible" : "hidden",
    ["--tm-tooltip-arrow" as string]: `${coords.arrow}px`,
  };

  return createPortal(
    <span
      ref={popupRef}
      className={`tm-app-tooltip-popup tm-app-tooltip-popup--${coords.side}`}
      role="tooltip"
      style={popupStyle}
    >
      <span className="tm-app-tooltip-label">{label}</span>
    </span>,
    document.body,
  );
}
