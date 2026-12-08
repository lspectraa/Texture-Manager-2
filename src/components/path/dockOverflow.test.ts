import { describe, expect, it } from "vitest";
import { dockContentNeedsArrows } from "./dockOverflow";

describe("dockContentNeedsArrows", () => {
  it("hides the arrows when every chip fits", () => {
    expect(
      dockContentNeedsArrows({ scrollWidth: 800, clientWidth: 800, arrowBudget: 0 }),
    ).toBe(false);
  });

  it("shows the arrows when the strip overflows with them hidden", () => {
    expect(
      dockContentNeedsArrows({ scrollWidth: 1100, clientWidth: 800, arrowBudget: 0 }),
    ).toBe(true);
  });

  it("hides the arrows when they are the only reason the strip overflows", () => {
    expect(
      dockContentNeedsArrows({ scrollWidth: 860, clientWidth: 780, arrowBudget: 80 }),
    ).toBe(false);
  });

  it("keeps the arrows when content still overflows after their space is restored", () => {
    expect(
      dockContentNeedsArrows({ scrollWidth: 1200, clientWidth: 800, arrowBudget: 80 }),
    ).toBe(true);
  });
});
