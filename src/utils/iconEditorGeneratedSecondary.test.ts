import { describe, expect, it } from "vitest";
import {
  composeSecondarySource,
  generateSecondaryLayer,
  type SecondaryPixels,
  type SecondarySourceLayer,
} from "./iconEditorGeneratedSecondary";

/**
 * `#` outline, `W` color 1 art, `s` soft outline pixel, `g` and `f` see-through color 1 art.
 * `k` and `w` are outline and art as packs with a reduced palette store them, not quite opaque.
 */
const PIXELS: Record<string, readonly [number, number, number, number]> = {
  ".": [0, 0, 0, 0],
  "#": [0, 0, 0, 255],
  W: [255, 255, 255, 255],
  s: [0, 0, 0, 128],
  g: [255, 255, 255, 110],
  f: [255, 255, 255, 60],
  k: [0, 0, 0, 238],
  w: [255, 255, 255, 238],
};

function sprite(rows: readonly string[]): SecondaryPixels {
  return {
    width: rows[0].length,
    height: rows.length,
    data: new Uint8ClampedArray(rows.flatMap((row) => [...row].flatMap((key) => PIXELS[key]))),
  };
}

function layer(rows: readonly string[], x = 0, y = 0): SecondarySourceLayer {
  return { pixels: sprite(rows), offset: { x, y } };
}

/** `o` where the generated sprite is white, `.` where it is empty. */
function filledRows(generated: SecondarySourceLayer | null): string[] | null {
  if (!generated) {
    return null;
  }
  const { width, height, data } = generated.pixels;
  return Array.from({ length: height }, (_, y) =>
    Array.from({ length: width }, (_, x) => {
      const pixel = [...data.subarray((y * width + x) * 4, (y * width + x) * 4 + 4)].join();
      expect(["0,0,0,0", "255,255,255,255"]).toContain(pixel);
      return pixel === "0,0,0,0" ? "." : "o";
    }).join(""),
  );
}

const fill = (rows: readonly string[]) => filledRows(generateSecondaryLayer(layer(rows), null));

describe("generated secondary fill", () => {
  it("fills everything inside the outline, behind color 1 too, and nothing else", () => {
    expect(
      fill([
        ".#####.",
        "##WW..#",
        "#WW...#",
        "#W....#",
        ".#####.",
      ]),
    ).toEqual([
      ".......",
      "..oooo.",
      ".ooooo.",
      ".ooooo.",
      ".......",
    ]);
  });

  it("does not leak through a one-pixel diagonal outline", () => {
    expect(
      fill([
        "...#...",
        "..#.#..",
        ".#...#.",
        "#.....#",
        ".#...#.",
        "..#.#..",
        "...#...",
      ]),
    ).toEqual([
      ".......",
      "...o...",
      "..ooo..",
      ".ooooo.",
      "..ooo..",
      "...o...",
      ".......",
    ]);
  });

  it("goes behind the soft inner edge of the outline but not the soft outer edge", () => {
    expect(
      fill([
        ".sssssss.",
        "s#######s",
        "s#sssss#s",
        "s#s...s#s",
        "s#sssss#s",
        "s#######s",
        ".sssssss.",
      ]),
    ).toEqual([
      ".........",
      ".........",
      "..ooooo..",
      "..ooooo..",
      "..ooooo..",
      ".........",
      ".........",
    ]);
  });

  it("fills behind see-through color 1 art inside the outline", () => {
    expect(fill(["#####", "#gfg#", "#fgf#", "#####"])).toEqual([".....", ".ooo.", ".ooo.", "....."]);
  });

  it("treats almost opaque outlines and art as solid", () => {
    expect(fill(["kk#kk", "kwWwk", "#w.wk", "kkk#k"])).toEqual([".....", ".ooo.", ".ooo.", "....."]);
  });

  it("leaves channels and notches that are open to the outside empty", () => {
    expect(
      fill([
        "####.####",
        "#..#.#..#",
        "#..#.#..#",
        "####.####",
        "#.......#",
        "#..###..#",
        "####.####",
      ]),
    ).toEqual([
      ".........",
      ".oo...oo.",
      ".oo...oo.",
      ".........",
      ".........",
      ".........",
      ".........",
    ]);
  });

  it("stays off line work joined to the outline and goes behind separate details", () => {
    expect(
      fill([
        "#########",
        "#...#...#",
        "#...#...#",
        "#...#.#.#",
        "#...#...#",
        "#########",
      ]),
    ).toEqual([
      ".........",
      ".ooo.ooo.",
      ".ooo.ooo.",
      ".ooo.ooo.",
      ".ooo.ooo.",
      ".........",
    ]);
  });

  it("stays one pixel inside artwork that has no dark outline", () => {
    expect(fill([".WWWW.", "WWWWWW", "WWWWWW", ".WWWW."])).toEqual([
      "......",
      ".oooo.",
      ".oooo.",
      "......",
    ]);
  });

  it("ignores lone see-through pixels in soft smoke", () => {
    expect(fill(["sssss", "sssss", "ssfss", "sssss", "sssss"])).toBeNull();
  });

  it("returns nothing when no outline is closed", () => {
    expect(fill(["....", "...."])).toBeNull();
    expect(fill(["####", "#..#", "#..#", "#..#"])).toBeNull();
    expect(generateSecondaryLayer(layer(["."]), null)).toBeNull();
  });
});

describe("generated secondary placement", () => {
  it("keeps the size and offset of the primary when there is no extra sprite", () => {
    const generated = generateSecondaryLayer(layer(["####", "#..#", "####"], 3.5, -2), null);
    expect(generated?.offset).toEqual({ x: 3.5, y: -2 });
    expect(generated?.pixels).toMatchObject({ width: 4, height: 3 });
  });

  it("uses an outline that is in the extra sprite", () => {
    const outline = layer(["######", "#....#", "#....#", "######"], 1, 2);
    expect(filledRows(generateSecondaryLayer(layer(["gg", "gg"], 1, 2), outline))).toEqual([
      "......",
      ".oooo.",
      ".oooo.",
      "......",
    ]);
  });

  it("stays on the primary's pixels when the extra sprite sticks out on one side", () => {
    const primary = layer(["#####", "#...#", "#####"], 10, 20);
    // Two pixels to the left of the primary's left edge and one above its top edge.
    const extra = layer(["WW"], 10 - 3.5, 20 + 2);
    const generated = generateSecondaryLayer(primary, extra);
    expect(filledRows(generated)).toEqual([".......", ".......", "...ooo.", "......."]);
    // Plist offsets are sprite centers, Y up: turn them back into top-left corners.
    const corner = ({ pixels, offset }: SecondarySourceLayer) => ({
      left: offset.x - pixels.width / 2,
      top: -offset.y - pixels.height / 2,
    });
    const from = corner(primary);
    const to = corner(generated!);
    expect([from.left - to.left, from.top - to.top]).toEqual([2, 1]);
  });

  it("rounds the extra sprite, not the primary, when they are half a pixel apart", () => {
    const composed = composeSecondarySource(layer(["###", "#.#", "###"], 0, 0), layer(["WW"], 0, 0));
    expect((composed.offset.x - composed.pixels.width / 2) % 1).toBe(-0.5);
    expect(composed.pixels).toMatchObject({ width: 3, height: 3 });
    expect(composed.offset).toEqual({ x: 0, y: 0 });
  });

  it("blends the extra sprite over the primary", () => {
    const { data } = composeSecondarySource(layer(["#"]), layer(["s"])).pixels;
    expect([...data]).toEqual([0, 0, 0, 255]);
    const soft = composeSecondarySource(layer(["."]), layer(["g"])).pixels.data;
    expect([...soft]).toEqual([255, 255, 255, 110]);
  });
});
