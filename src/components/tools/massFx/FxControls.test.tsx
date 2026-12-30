/**
 * @vitest-environment jsdom
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { act, useState, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { massFxContourPoints, type MassFxContour } from "../../../domain/massFx";
import { initAppI18n } from "../../../i18n";
import { FxContour } from "./FxControls";

let root: Root | null = null;
let container: HTMLDivElement | null = null;
let latest: MassFxContour = { preset: "linear", points: [] };

function Harness({ start }: { start: MassFxContour }): ReactElement {
  const [contour, setContour] = useState(start);
  latest = contour;
  return (
    <FxContour
      label="Contour"
      value={contour}
      antiAliased={false}
      onChange={setContour}
      onAntiAliasedChange={() => undefined}
    />
  );
}

async function addPoint(): Promise<void> {
  const found = [...document.querySelectorAll<HTMLButtonElement>("button")].find(
    (node) => node.textContent?.trim() === "Add point",
  );
  if (!found) throw new Error("missing Add point");
  await act(async () => {
    found.click();
  });
}

beforeEach(async () => {
  await initAppI18n("en");
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  root = null;
  container?.remove();
  container = null;
});

describe("Mass FX contour editor", () => {
  it("adds a point the engine keeps, also to a curve with a point in the middle", async () => {
    // The engine keeps one point for each input, so two points with one input are one point.
    const cone = massFxContourPoints({ preset: "cone", points: [] }).map((point) => ({ ...point }));
    expect(cone.map((point) => point.x)).toContain(128);
    await act(async () => {
      root?.render(<Harness start={{ preset: "custom", points: cone }} />);
    });

    for (let added = 1; added <= 3; added += 1) {
      await addPoint();
      const inputs = latest.points.map((point) => point.x);
      expect(latest.preset).toBe("custom");
      expect(inputs).toHaveLength(cone.length + added);
      expect(new Set(inputs).size).toBe(inputs.length);
      // One row of sliders for each point.
      expect(document.querySelectorAll(".tm-fx-stop")).toHaveLength(inputs.length);
    }
  });
});
