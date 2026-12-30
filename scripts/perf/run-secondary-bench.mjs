// Times the Icon Editor's secondary color generator on generated icons and on real packs.
// Usage: node scripts/perf/run-secondary-bench.mjs --out <results.json> [--runs 7]
//        [--source src/utils/iconEditorGeneratedSecondary.ts] [--packs <folder>] [--sheets 40]
//        [--only substring,substring]
// One new process per set and run. Each process generates the secondary of every icon of the set
// once with a cold JIT ("first") and twice more ("warm"), and prints a digest of what came out.
// `--source` measures another version of the generator. `--packs` adds real packs: one sub-folder
// per pack. The folder is only read. See docs/processes/performance-benchmarks.md.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { cpus } from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import {
  packsWithIcons,
  readSheetFrames,
  spread,
  syntheticIcon,
  trimmedLayer,
} from "./pack-icons.mjs";

const SELF = fileURLToPath(import.meta.url);
const DEFAULT_SOURCE = resolve(dirname(SELF), "../../src/utils/iconEditorGeneratedSecondary.ts");
/** Generated sets: name, icon size in pixels, number of icons. */
const SYNTHETIC_SETS = [
  ["synthetic-hd-64", 64, 48],
  ["synthetic-uhd-128", 128, 48],
  ["synthetic-uhd-256", 256, 24],
  ["synthetic-large-512", 512, 8],
];

const { values: args } = parseArgs({
  options: {
    out: { type: "string" },
    runs: { type: "string", default: "7" },
    source: { type: "string", default: DEFAULT_SOURCE },
    packs: { type: "string" },
    sheets: { type: "string", default: "40" },
    only: { type: "string", default: "" },
    set: { type: "string" },
  },
});

/** The components of a set: a primary sprite and the extra sprite drawn over it, if any. */
function componentsOf(setName) {
  const synthetic = SYNTHETIC_SETS.find(([name]) => name === setName);
  const sheets = synthetic
    ? Array.from({ length: synthetic[2] }, (_, index) =>
        syntheticIcon(`player_${String(index + 1).padStart(2, "0")}`, synthetic[1], index + 1),
      )
    : spread(
        packsWithIcons(resolve(args.packs)).find((pack) => pack.name === setName).sheets,
        Number(args.sheets),
      ).map(readSheetFrames);
  const components = [];
  for (const frames of sheets) {
    const sprites = new Map();
    for (const frame of frames) {
      const layer = trimmedLayer(frame);
      if (layer) {
        sprites.set(frame.name, layer);
      }
    }
    for (const [name, primary] of sprites) {
      const stem = /^(.+_\d+)_001\.png$/.exec(name)?.[1];
      // `_2` and `_3` are the secondary and the capsule of another sprite, not components.
      if (!stem || (/_[23]$/.test(stem) && sprites.has(`${stem.slice(0, -2)}_001.png`))) {
        continue;
      }
      components.push({ primary, extra: sprites.get(`${stem}_extra_001.png`) ?? null });
    }
  }
  return components;
}

async function runSet(setName) {
  const { generateSecondaryLayer } = await import(pathToFileURL(resolve(args.source)).href);
  const components = componentsOf(setName);
  const pass = () => {
    const started = performance.now();
    const made = components.map(({ primary, extra }) => generateSecondaryLayer(primary, extra));
    return { ms: performance.now() - started, made };
  };
  const first = pass();
  const warm = [pass().ms, pass().ms];
  const hash = createHash("sha256");
  let filled = 0;
  for (const layer of first.made) {
    if (!layer) {
      hash.update("null");
      continue;
    }
    filled += 1;
    hash.update(`${layer.pixels.width}x${layer.pixels.height}@${layer.offset.x},${layer.offset.y}`);
    hash.update(layer.pixels.data);
  }
  const pixels = components.reduce(
    (sum, { primary }) => sum + primary.pixels.width * primary.pixels.height,
    0,
  );
  console.log(
    `SECONDARY_RESULT ${JSON.stringify({
      components: components.length,
      filled,
      megapixels: pixels / 1e6,
      firstMs: first.ms,
      warmMs: Math.min(...warm),
      maxRssMb: process.resourceUsage().maxRSS / 1024,
      digest: hash.digest("hex").slice(0, 16),
    })}`,
  );
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

if (args.set) {
  await runSet(args.set);
} else {
  if (!args.out) {
    throw new Error("--out is required");
  }
  const wanted = args.only.split(",").filter(Boolean);
  const names = [
    ...SYNTHETIC_SETS.map(([name]) => name),
    ...(args.packs ? packsWithIcons(resolve(args.packs)).map((pack) => pack.name) : []),
  ].filter((name) => wanted.length === 0 || wanted.some((part) => name.includes(part)));
  const results = [];
  for (const name of names) {
    const runs = [];
    for (let run = 0; run < Number(args.runs); run += 1) {
      const child = [SELF, "--set", name, "--source", args.source, "--sheets", args.sheets];
      const output = execFileSync(process.execPath, args.packs ? [...child, "--packs", args.packs] : child, {
        encoding: "utf8",
        maxBuffer: 1 << 26,
      });
      const line = output.split("\n").find((text) => text.startsWith("SECONDARY_RESULT "));
      runs.push(JSON.parse(line.slice(line.indexOf("{"))));
    }
    const digests = [...new Set(runs.map((run) => run.digest))];
    const result = {
      name,
      components: runs[0].components,
      filled: runs[0].filled,
      megapixels: runs[0].megapixels,
      firstMs: median(runs.map((run) => run.firstMs)),
      warmMs: median(runs.map((run) => run.warmMs)),
      maxRssMb: median(runs.map((run) => run.maxRssMb)),
      digests,
      runs,
    };
    results.push(result);
    console.log(
      `${name.padEnd(24)} ${String(result.components).padStart(4)} components ` +
        `${result.megapixels.toFixed(2).padStart(6)} MP  first ${result.firstMs.toFixed(2).padStart(9)} ms` +
        `  warm ${result.warmMs.toFixed(2).padStart(9)} ms  rss ${result.maxRssMb.toFixed(0).padStart(4)} MB` +
        `  n=${runs.length}  ${digests.join(",")}`,
    );
  }
  writeFileSync(
    resolve(args.out),
    `${JSON.stringify(
      {
        date: new Date().toISOString(),
        node: process.version,
        cpu: cpus()[0]?.model,
        processesPerSet: Number(args.runs),
        sheetsPerPack: Number(args.sheets),
        source: resolve(args.source),
        results,
      },
      null,
      2,
    )}\n`,
  );
}
