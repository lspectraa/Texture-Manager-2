/**
 * @vitest-environment jsdom
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OperationProgressFeed } from "../domain/operationProgressFeed";
import { initAppI18n } from "../i18n";
import { OperationProgressOverlay } from "./OperationProgressOverlay";

const requestOperationCancel = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock("../services/tauriOperations", () => ({
  isTauriRuntime: () => true,
  requestOperationCancel,
}));

const progress = (spritesCompleted: number) => ({
  gamesheetName: "GJ_GameSheet03-uhd",
  spritesCompleted,
  spritesTotal: 100,
  plistsCompleted: 1,
  plistsTotal: 4,
});

let root: Root;
let host: HTMLElement;
let feed: OperationProgressFeed;

beforeEach(async () => {
  await initAppI18n("en");
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000);
  feed = new OperationProgressFeed();
  feed.start();
  host = document.createElement("div");
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
});

describe("OperationProgressOverlay", () => {
  it("follows the feed, including progress from before it was shown", () => {
    feed.push(progress(10));
    act(() => root.render(<OperationProgressOverlay state="working" feed={feed} />));
    expect(host.querySelector(".tm-progress-sheet")?.textContent).toContain("GJ_GameSheet03-uhd");
    expect(host.textContent).toContain("10");
    act(() => feed.push(progress(55)));
    expect(host.querySelector(".tm-progress-count")?.textContent).toContain("55");
  });

  it("estimates the remaining time from the start of the operation", () => {
    act(() => root.render(<OperationProgressOverlay state="working" feed={feed} />));
    act(() => {
      vi.advanceTimersByTime(10_000);
      feed.push(progress(50));
    });
    act(() => {
      vi.advanceTimersByTime(250);
    });
    // Half of the work took 10 s, so about 10 s are left.
    expect(host.textContent).toMatch(/1[01]s/);
  });

  it("cancels once and shows the result without the details", () => {
    act(() => root.render(<OperationProgressOverlay state="working" feed={feed} />));
    const cancel = host.querySelector<HTMLButtonElement>(".tm-progress-cancel");
    act(() => cancel?.click());
    expect(requestOperationCancel).toHaveBeenCalledTimes(1);
    expect(cancel?.disabled).toBe(true);
    act(() => root.render(<OperationProgressOverlay state="warning" feed={feed} />));
    expect(host.querySelector(".tm-progress-check-warning")).not.toBeNull();
    expect(host.querySelector(".tm-progress-cancel")).toBeNull();
  });
});
