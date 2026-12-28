/**
 * @vitest-environment jsdom
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { lazyPanel } from "./lazyPanel";

type Props = { label: string };
const Panel = ({ label }: Props) => <p>{label}</p>;

let root: Root | null = null;
let host: HTMLElement;

async function render(element: React.ReactElement): Promise<void> {
  if (!root) {
    host = document.createElement("div");
    root = createRoot(host);
  }
  await act(async () => {
    root?.render(element);
  });
}

afterEach(() => {
  act(() => root?.unmount());
  root = null;
});

describe("lazyPanel", () => {
  it("loads the panel once when it is first shown, and passes its props", async () => {
    const load = vi.fn(async () => Panel);
    const Lazy = lazyPanel<Props>(load);
    expect(load).not.toHaveBeenCalled();
    await render(<Lazy label="first" />);
    expect(host.textContent).toBe("first");
    await render(<Lazy label="second" />);
    expect(host.textContent).toBe("second");
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("shows a preloaded panel in the first render", async () => {
    const Lazy = lazyPanel<Props>(async () => Panel);
    expect(await Lazy.preload()).toBe(true);
    host = document.createElement("div");
    root = createRoot(host);
    // A synchronous act does not wait for promises.
    act(() => root?.render(<Lazy label="now" />));
    expect(host.textContent).toBe("now");
  });

  it("tries again after a failed load", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const load = vi.fn(async () => Panel).mockRejectedValueOnce(new Error("disk"));
    const Lazy = lazyPanel<Props>(load);
    await render(<Lazy label="shown" />);
    expect(host.textContent).toBe("");
    await render(<Lazy key="opened again" label="shown" />);
    expect(host.textContent).toBe("shown");
    expect(logged).toHaveBeenCalledTimes(1);
    logged.mockRestore();
  });
});
