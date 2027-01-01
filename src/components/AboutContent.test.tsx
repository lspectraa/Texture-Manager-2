/**
 * @vitest-environment jsdom
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { BUNDLED_SYMBOL_SETS } from "../config/menuMakerSymbolSets";
import { initAppI18n } from "../i18n";
import { AboutContent } from "./AboutContent";

const shell = vi.hoisted(() => ({ mobile: false }));

vi.mock("../utils/platform", async (original) => ({
  ...(await original<typeof import("../utils/platform")>()),
  isMobileShell: () => shell.mobile,
}));

let container: HTMLDivElement;
let root: Root;

beforeAll(async () => {
  await initAppI18n("en");
});

beforeEach(() => {
  shell.mobile = false;
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
});

function symbolSetLines(): string[] {
  return [...container.querySelectorAll('[data-about-list="symbol-sets"] li')].map(
    (line) => line.textContent ?? "",
  );
}

describe("About: the symbol sets of Menu Maker", () => {
  it("names the five sets Menu Maker ships, each with its license and who made it", () => {
    expect(BUNDLED_SYMBOL_SETS.map((set) => set.id)).toEqual([
      "phosphor",
      "lucide",
      "tabler",
      "fontawesome",
      "game-icons",
    ]);

    act(() => {
      root.render(<AboutContent />);
    });

    expect(symbolSetLines()).toEqual([
      "Phosphor Icons — MIT, by Phosphor Icons",
      "Lucide — ISC, by Lucide Icons and Contributors",
      "Tabler Icons — MIT, by Paweł Kuna",
      "Font Awesome Free — CC-BY-4.0, by Fonticons, Inc. (credit required)",
      "game-icons.net — CC-BY-3.0, by the game-icons.net contributors (credit required)",
    ]);
    expect(container.textContent).toContain("MIT / ISC / CC-BY-4.0 / CC-BY-3.0");
  });

  it("leaves the sets out on the phone, where Menu Maker is not built in", () => {
    shell.mobile = true;
    act(() => {
      root.render(<AboutContent />);
    });
    expect(symbolSetLines()).toEqual([]);
    expect(container.textContent).not.toContain("Phosphor");
    // The rest of the page is still there.
    expect(container.textContent).toContain("Waifu2x");
  });
});
