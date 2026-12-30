import { describe, expect, it } from "vitest";
import {
  composeSecondarySource,
  generateSecondaryLayer,
  type SecondaryPixels,
  type SecondarySourceLayer,
} from "./iconEditorGeneratedSecondary";

/**
 * `#` outline, `W` color 1 art, `s` soft outline pixel, `g` and `f` see-through color 1 art.
 * `k` and `w` are outline and art that is not quite opaque, as at the end of a fade and in packs
 * with a reduced palette. `S` is a soft outline pixel that is nearly opaque.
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
  S: [0, 0, 0, 200],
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

/** The pixel and the up to eight around it. */
function neighbors(width: number, height: number, index: number): number[] {
  const x = index % width;
  const y = (index - x) / width;
  const found: number[] = [];
  for (let ny = Math.max(0, y - 1); ny <= Math.min(height - 1, y + 1); ny += 1) {
    for (let nx = Math.max(0, x - 1); nx <= Math.min(width - 1, x + 1); nx += 1) {
      found.push(ny * width + nx);
    }
  }
  return found;
}

/** Empty pixels that can be reached from the edge of the drawing. */
function surroundings(rows: readonly string[]): Set<number> {
  const width = rows[0].length;
  const found = new Set<number>();
  const visit = (x: number, y: number): void => {
    if (rows[y]?.[x] === "." && !found.has(y * width + x)) {
      found.add(y * width + x);
      visit(x - 1, y);
      visit(x + 1, y);
      visit(x, y - 1);
      visit(x, y + 1);
    }
  };
  rows.forEach((row, y) => {
    [...row].forEach((_, x) => {
      if (x === 0 || y === 0 || x === width - 1 || y === rows.length - 1) {
        visit(x, y);
      }
    });
  });
  return found;
}

/**
 * How an icon looks when it is drawn scaled: every sprite is smoothed on its own and then stacked.
 * `gap` is the most background that shows between color 2 and the art around it, `fringe` the most
 * color 2 in a sample that is mostly outside the icon.
 */
function drawScaled(
  rows: readonly string[],
  scale: number,
  secondary = generateSecondaryLayer(layer(rows), null)?.pixels,
): { gap: number; fringe: number } {
  const { width, height, data } = sprite(rows);
  if (!secondary) {
    throw new Error("nothing generated");
  }
  const outside = surroundings(rows);
  const result = { gap: 0, fringe: 0 };
  for (let y = 0; y < Math.floor(height * scale); y += 1) {
    for (let x = 0; x < Math.floor(width * scale); x += 1) {
      const [fromX, fromY] = [(x + 0.5) / scale - 0.5, (y + 0.5) / scale - 0.5];
      const [left, top] = [Math.floor(fromX), Math.floor(fromY)];
      const [right, bottom] = [fromX - left, fromY - top];
      let [icon, color, away] = [0, 0, 0];
      let touchesHole = false;
      for (const [px, py, share] of [
        [left, top, (1 - right) * (1 - bottom)],
        [left + 1, top, right * (1 - bottom)],
        [left, top + 1, (1 - right) * bottom],
        [left + 1, top + 1, right * bottom],
      ]) {
        const index = py * width + px;
        if (px < 0 || py < 0 || px >= width || py >= height || outside.has(index)) {
          away += share;
        } else {
          icon += (share * data[index * 4 + 3]) / 255;
          color += (share * secondary.data[index * 4 + 3]) / 255;
          touchesHole ||= data[index * 4 + 3] < 255 && secondary.data[index * 4 + 3] > 0;
        }
      }
      if (away >= 0.5) {
        result.fringe = Math.max(result.fringe, (1 - icon) * color);
      } else if (touchesHole) {
        result.gap = Math.max(result.gap, (1 - icon) * (1 - color - away));
      }
    }
  }
  return result;
}

describe("generated secondary fill", () => {
  it("fills the see-through part and one pixel around it, not all the color 1 art", () => {
    expect(
      fill([
        "##########",
        "#WWWW....#",
        "#WWWW....#",
        "#WWWW....#",
        "#WWWWWWWW#",
        "#WWWWWWWW#",
        "##########",
      ]),
    ).toEqual([
      "....oooooo",
      "....oooooo",
      "....oooooo",
      "....oooooo",
      "....oooooo",
      "..........",
      "..........",
    ]);
  });

  it("covers every enclosed hole and leaves separate closed art alone", () => {
    expect(
      fill([
        "#####..#####..#####",
        "#...#..#WWW#..#W.W#",
        "#...#..#WWW#..#...#",
        "#...#..#WWW#..#W.W#",
        "#####..#####..#####",
      ]),
    ).toEqual([
      "ooooo..........ooo.",
      "ooooo.........ooooo",
      "ooooo.........ooooo",
      "ooooo.........ooooo",
      "ooooo..........ooo.",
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
      "...o...",
      "..ooo..",
      ".ooooo.",
      "ooooooo",
      ".ooooo.",
      "..ooo..",
      "...o...",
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
      ".ooooooo.",
      ".ooooooo.",
      ".ooooooo.",
      ".ooooooo.",
      ".ooooooo.",
      ".........",
    ]);
  });

  it("fills behind see-through color 1 art inside the outline", () => {
    expect(fill(["#####", "#gfg#", "#fgf#", "#####"])).toEqual(["ooooo", "ooooo", "ooooo", "ooooo"]);
  });

  it("treats almost opaque outlines and art as solid", () => {
    expect(fill(["kkk#kkk", "k..#wwk", "#..#wwk", "kkkk#kk"])).toEqual([
      "oooo...",
      "oooo...",
      "oooo...",
      "oooo...",
    ]);
  });

  it("follows color 1 art that fades out until it is fully opaque", () => {
    expect(fill(["#########", "#WWWwwgf#", "#WWWwwgf#", "#########"])).toEqual([
      "...oooooo",
      "...oooooo",
      "...oooooo",
      "...oooooo",
    ]);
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
      "oooo.oooo",
      "oooo.oooo",
      "oooo.oooo",
      "oooo.oooo",
      ".........",
      ".........",
      ".........",
    ]);
  });

  it("runs on behind thin detail lines and stops one pixel under wide ones", () => {
    expect(
      fill([
        "##############",
        "#..#..####...#",
        "#..#..####.#.#",
        "#..#..####...#",
        "##############",
      ]),
    ).toEqual([
      "ooooooo..ooooo",
      "ooooooo..ooooo",
      "ooooooo..ooooo",
      "ooooooo..ooooo",
      "ooooooo..ooooo",
    ]);
  });

  it("ignores see-through specks in soft smoke", () => {
    expect(fill(["sssss", "sssss", "ssfss", "sssss", "sssss"])).toBeNull();
    expect(fill(["ssssss", "ssssss", "ssffss", "sssfss", "ssssss", "ssssss"])).toBeNull();
  });

  it("keeps tiny holes that have an outline of their own", () => {
    expect(fill([".##.", "#..#", ".##."])).toEqual([".oo.", "oooo", ".oo."]);
  });

  it("keeps tiny clear holes in an outline that is soft all the way through", () => {
    expect(fill([".SSS.", "S...S", ".SSS."])).toEqual([".ooo.", "ooooo", ".ooo."]);
  });

  it("returns nothing when color 2 has nowhere to show", () => {
    expect(fill(["....", "...."])).toBeNull();
    expect(fill(["####", "#..#", "#..#", "#..#"])).toBeNull();
    expect(fill(["#####", "#WWW#", "#W#W#", "#####"])).toBeNull();
    expect(generateSecondaryLayer(layer(["."]), null)).toBeNull();
  });
});

describe("generated secondary next to a hand-made one", () => {
  /** `o` where an artist paints color 2: the holes and one pixel under the art around them. */
  const HAND_MADE = [
    {
      name: "round eye in solid art",
      icon: [
        "..#######..",
        ".#WWWWWWW#.",
        "#WWW###WWW#",
        "#WW#...#WW#",
        "#WW#...#WW#",
        "#WW#...#WW#",
        "#WWW###WWW#",
        ".#WWWWWWW#.",
        "..#######..",
      ],
      secondary: [
        "...........",
        "...........",
        "...ooooo...",
        "...ooooo...",
        "...ooooo...",
        "...ooooo...",
        "...ooooo...",
        "...........",
        "...........",
      ],
    },
    {
      name: "one half in each color",
      icon: [
        "###########",
        "#WWW##....#",
        "#WWW##....#",
        "#WWW##....#",
        "###########",
      ],
      secondary: [
        ".....oooooo",
        ".....oooooo",
        ".....oooooo",
        ".....oooooo",
        ".....oooooo",
      ],
    },
    {
      name: "color 1 fading into color 2",
      icon: [
        "##########",
        "#WWWgggff#",
        "#WWWgggff#",
        "##########",
      ],
      secondary: ["...ooooooo", "...ooooooo", "...ooooooo", "...ooooooo"],
    },
  ];

  it.each(HAND_MADE)("has the same shape and place: $name", ({ icon, secondary }) => {
    expect(fill(icon)).toEqual(secondary);
  });
});

describe("generated secondary stroke", () => {
  /** An empty border around the art, so that scaling can blend it with the outside. */
  const framed = (rows: readonly string[]): string[] => {
    const empty = ".".repeat(rows[0].length + 4);
    return [empty, empty, ...rows.map((row) => `..${row}..`), empty, empty];
  };
  const THICK = framed([
    "#########",
    "#########",
    "#########",
    "###...###",
    "###.W.###",
    "###...###",
    "#########",
    "#########",
    "#########",
  ]);
  const TWO_WIDE = framed(["######", "######", "##..##", "##..##", "######", "######"]);
  const THIN = framed(["######", "#....#", "#....#", "#....#", "######"]);
  const DIAMOND = framed(["...#...", "..#.#..", ".#...#.", "#.....#", ".#...#.", "..#.#..", "...#..."]);
  const DETAILS = framed([
    "###########",
    "#....#....#",
    "#.WW.#.#..#",
    "#.WW.#....#",
    "#....##.###",
    "####...#...",
    "...#####...",
  ]);
  const SOFT = framed([
    ".sssssss.",
    "s#######s",
    "s#sssss#s",
    "s#s...s#s",
    "s#sssss#s",
    "s#######s",
    ".sssssss.",
  ]);
  const FAINT = framed([".sssss.", "s.....s", "s.....s", "s.....s", ".sssss."]);
  const shapes = Object.entries({ THICK, TWO_WIDE, THIN, DIAMOND, DETAILS, SOFT, FAINT });

  it.each(shapes)("is one pixel wide on every side, no more and no less: %s", (_, rows) => {
    const icon = sprite(rows);
    const { data } = generateSecondaryLayer(layer(rows), null)!.pixels;
    const isFilled = (index: number) => data[index * 4 + 3] === 255;
    const isSolid = (index: number) => icon.data[index * 4 + 3] === 255;
    let stroke = 0;
    for (let index = 0; index < icon.width * icon.height; index += 1) {
      const near = neighbors(icon.width, icon.height, index);
      if (isFilled(index) && !isSolid(index)) {
        // Beside a filled hole everything solid is filled too, so nothing can show in between.
        expect(near.filter(isSolid).every(isFilled)).toBe(true);
      } else if (isFilled(index)) {
        stroke += 1;
        expect(near.some((next) => isFilled(next) && !isSolid(next))).toBe(true);
      }
    }
    if (rows !== FAINT) {
      expect(stroke).toBeGreaterThan(0);
    }
  });

  it("goes under an outline that is only one pixel wide", () => {
    expect(fill(["####", "#..#", "#..#", "####"])).toEqual(["oooo", "oooo", "oooo", "oooo"]);
  });

  it("goes under a thin outline that is soft all the way through", () => {
    expect(fill(FAINT)).toEqual(
      framed([".ooooo.", "ooooooo", "ooooooo", "ooooooo", ".ooooo."]),
    );
  });

  it.each(shapes)("never colors a pixel outside the icon: %s", (_, rows) => {
    const filled = fill(rows)!.join("");
    expect([...surroundings(rows)].filter((index) => filled[index] === "o")).toEqual([]);
  });

  it.each([0.5, 0.7, 1, 1.3, 1.6, 2, 3])("leaves no gap to the outline when drawn at %f", (scale) => {
    for (const [name, rows] of shapes) {
      expect(drawScaled(rows, scale).gap, name).toBeCloseTo(0, 9);
    }
  });

  it("closes the gap that shows without it", () => {
    const holesOnly = sprite(THIN.map((row) => row.replace(/#/g, ".")));
    const outside = surroundings(THIN);
    for (let index = 0; index < holesOnly.width * holesOnly.height; index += 1) {
      if (THIN.join("")[index] === "." && !outside.has(index)) {
        holesOnly.data.fill(255, index * 4, index * 4 + 4);
      }
    }
    expect(drawScaled(THIN, 1.6, holesOnly).gap).toBeGreaterThan(0.2);
    expect(drawScaled(THIN, 1.6).gap).toBeCloseTo(0, 9);
  });

  it("keeps color 2 out of the surroundings", () => {
    for (const scale of [0.7, 1, 1.6]) {
      expect(drawScaled(THICK, scale).fringe).toBe(0);
      expect(drawScaled(TWO_WIDE, scale).fringe).toBe(0);
      // A one-pixel outline fades out over the stroke, so at most a quarter of a pixel shows.
      expect(drawScaled(THIN, scale).fringe).toBeLessThanOrEqual(0.25);
    }
    expect(drawScaled(THIN, 1).fringe).toBe(0);
  });

  it("does not touch the sprites it reads", () => {
    const primary = layer(THICK);
    const extra = layer(["##", "##"]);
    const before = [primary, extra].map(({ pixels }) => [...pixels.data]);
    generateSecondaryLayer(primary, extra);
    expect([primary, extra].map(({ pixels }) => [...pixels.data])).toEqual(before);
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
      "oooooo",
      "oooooo",
      "oooooo",
      "oooooo",
    ]);
  });

  it("stays on the primary's pixels when the extra sprite sticks out on one side", () => {
    const primary = layer(["#####", "#...#", "#####"], 10, 20);
    // Two pixels to the left of the primary's left edge and one above its top edge.
    const extra = layer(["WW"], 10 - 3.5, 20 + 2);
    const generated = generateSecondaryLayer(primary, extra);
    expect(filledRows(generated)).toEqual([".......", "..ooooo", "..ooooo", "..ooooo"]);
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
