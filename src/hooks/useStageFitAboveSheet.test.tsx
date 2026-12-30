/**
 * @vitest-environment jsdom
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { act, useRef, useState, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fitIntoView, useStageFitAboveSheet } from "./useStageFitAboveSheet";

const VIEW = { left: 0, top: 100, right: 400, bottom: 300 };

describe("fitting the icon above a sheet", () => {
  it("moves the icon to the middle and never makes it bigger", () => {
    expect(fitIntoView({ left: 180, top: 400, right: 220, bottom: 440 }, VIEW)).toEqual({ x: 0, y: -220, scale: 1 });
  });

  it("makes an icon smaller that is higher or wider than the room", () => {
    // 200 px high, less a margin of 10 px on both sides.
    expect(fitIntoView({ left: 100, top: 300, right: 300, bottom: 660 }, VIEW).scale).toBe(0.5);
    expect(fitIntoView({ left: 0, top: 190, right: 760, bottom: 210 }, VIEW).scale).toBe(0.5);
  });
});

type StageProps = { open: boolean; revision: number; layers?: boolean };

function Stage({ open, revision, layers = true }: StageProps): ReactElement {
  const portRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [content, setContent] = useState<HTMLElement | null>(null);
  useStageFitAboveSheet({ sheetContent: open ? content : null, scrollPortRef: portRef, stageRef, revision });
  return (
    <>
      <div data-box="port" ref={portRef}>
        <div data-box="stage" ref={stageRef}>
          {layers ? <i className="tm-icon-editor-layer" data-box="icon" /> : null}
        </div>
      </div>
      {open ? (
        <div role="dialog">
          <div ref={setContent} />
        </div>
      ) : null}
    </>
  );
}

describe("the stage while a sheet is open", () => {
  let root: Root;
  let container: HTMLDivElement;
  let boxes: Record<string, DOMRect>;

  beforeEach(() => {
    boxes = {
      port: new DOMRect(0, 100, 400, 700),
      stage: new DOMRect(0, 100, 400, 700),
      icon: new DOMRect(100, 500, 200, 200),
    };
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      return boxes[(this as HTMLElement).dataset.box ?? ""] ?? new DOMRect();
    });
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(500);
    vi.stubGlobal("innerHeight", 800);
    container = document.body.appendChild(document.createElement("div"));
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const draw = (props: StageProps) => act(async () => root.render(<Stage {...props} />));
  const style = () => container.querySelector<HTMLElement>("[data-box='stage']")!.style;

  it("shows the icon in the part above the sheet, and goes back when the sheet closes", async () => {
    await draw({ open: false, revision: 1 });
    expect(style().transform).toBe("");

    // 200 px are left between the top of the stage (100) and the sheet (800 - 500).
    await draw({ open: true, revision: 1 });
    expect(style().transform).toBe("translate(0px, -400px) scale(0.9)");
    expect(style().transformOrigin).toBe("200px 500px");

    await draw({ open: false, revision: 1 });
    expect(style().transform).toBe("");
    expect(style().transformOrigin).toBe("");
  });

  it("follows the icon when effects make it bigger", async () => {
    await draw({ open: true, revision: 1 });
    boxes.icon = new DOMRect(50, 450, 300, 300);
    await draw({ open: true, revision: 2 });
    expect(style().transform).toBe("translate(0px, -400px) scale(0.6)");
  });

  it("leaves the stage alone without an icon or without room above the sheet", async () => {
    await draw({ open: true, revision: 1, layers: false });
    expect(style().transform).toBe("");
    vi.stubGlobal("innerHeight", 600);
    await draw({ open: true, revision: 2 });
    expect(style().transform).toBe("");
  });
});
