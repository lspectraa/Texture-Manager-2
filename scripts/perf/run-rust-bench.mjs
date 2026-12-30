// Runs the Rust benchmark cases in src-tauri/src/core/perf_bench, one process per case and run.
// Usage: node scripts/perf/run-rust-bench.mjs --dir <scratch> --out <results.json>
//        [--runs 5] [--only substring,substring] [--bin <test binary>] [--packs <folder>]
// With --packs the cases run on every real pack in that folder instead of the generated
// fixtures. The folder is only read. Nothing in it may be committed.
// See docs/processes/performance-benchmarks.md.
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { cpus, totalmem } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const TAURI_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "../../src-tauri");
const TEST_PATH = "core::perf_bench::";

const { values: args } = parseArgs({
  options: {
    dir: { type: "string" },
    out: { type: "string" },
    runs: { type: "string", default: "5" },
    only: { type: "string", default: "" },
    bin: { type: "string" },
    packs: { type: "string" },
  },
});
if (!args.dir || !args.out) {
  throw new Error("--dir and --out are required");
}

function buildTestBinary() {
  const output = execFileSync(
    "cargo",
    ["test", "--release", "--locked", "--no-run", "--lib", "--message-format=json"],
    { cwd: TAURI_DIR, encoding: "utf8", maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "inherit"] },
  );
  const artifact = output
    .split("\n")
    .filter((line) => line.startsWith("{"))
    .map((line) => JSON.parse(line))
    .findLast((message) => message.executable && message.profile?.test);
  return artifact.executable;
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

const root = resolve(args.dir);
const binary = args.bin ? resolve(args.bin) : buildTestBinary();
mkdirSync(root, { recursive: true });

/** Finish earlier disk writes first, so one case does not slow the next. */
function flushDisk() {
  if (process.platform !== "win32") {
    execFileSync("sync");
  }
}

function runTest(name, extraEnv = {}) {
  return execFileSync(
    binary,
    [`${TEST_PATH}${name}`, "--exact", "--ignored", "--nocapture", "--test-threads=1"],
    {
      encoding: "utf8",
      maxBuffer: 1 << 26,
      env: {
        ...process.env,
        TM_PERF_DIR: root,
        TM_GAME_FILES_DIR: join(root, "appdata"),
        TM_GEOMETRY_DASH_DIR: join(root, "fixtures", "gd"),
        ...extraEnv,
      },
    },
  );
}

const caseTest = args.packs ? "packs::perf_pack_case" : "perf_case";
if (args.packs) {
  process.env.TM_PERF_PACKS_DIR = resolve(args.packs);
}

runTest("perf_fixtures");
const wanted = args.only.split(",").filter(Boolean);
const names = [...runTest(caseTest).matchAll(/PERF_NAME (\S+)/g)]
  .map((match) => match[1])
  .filter((name) => wanted.length === 0 || wanted.some((part) => name.includes(part)));

const results = [];
for (const name of names) {
  const runs = [];
  for (let run = 0; run < Number(args.runs); run += 1) {
    flushDisk();
    const line = runTest(caseTest, { TM_PERF_CASE: name })
      .split("\n")
      .find((text) => text.includes("PERF_RESULT "));
    runs.push(JSON.parse(line.slice(line.indexOf("{"))));
  }
  const samplesMs = runs.flatMap((run) => run.samplesMs);
  const digests = [...new Set(runs.map((run) => run.digest))];
  // Other numbers a case reports, such as the bytes that cross the IPC boundary.
  const noteNames = [...new Set(runs.flatMap((run) => Object.keys(run.notes ?? {})))];
  const notes = Object.fromEntries(
    noteNames.map((note) => [note, median(runs.flatMap((run) => run.notes?.[note] ?? []))]),
  );
  const noteText = noteNames.map((note) => `${note}=${notes[note].toFixed(1)}`).join(" ");
  if (samplesMs.length === 0) {
    results.push({ name, section: runs[0].section, workload: runs[0].workload, digests });
    console.log(`${name.padEnd(46)} ${digests.join(",")}`);
    continue;
  }
  const result = {
    name,
    section: runs[0].section,
    workload: runs[0].workload,
    medianMs: median(samplesMs),
    minMs: Math.min(...samplesMs),
    maxMs: Math.max(...samplesMs),
    peakRssMb: median(runs.map((run) => run.peakRssMb)),
    peakGrowthMb: median(runs.map((run) => run.peakGrowthMb)),
    digests,
    notes,
    samplesMs,
  };
  results.push(result);
  console.log(
    `${name.padEnd(46)} median ${result.medianMs.toFixed(2).padStart(10)} ms` +
      `  min ${result.minMs.toFixed(2).padStart(10)}  max ${result.maxMs.toFixed(2).padStart(10)}` +
      `  peak ${result.peakRssMb.toFixed(0).padStart(5)} MB  n=${samplesMs.length}  ${digests.join(",")}` +
      (noteText ? `  ${noteText}` : ""),
  );
}

writeFileSync(
  resolve(args.out),
  `${JSON.stringify(
    {
      date: new Date().toISOString(),
      cpu: cpus()[0]?.model,
      cores: cpus().length,
      memoryGb: Math.round(totalmem() / 2 ** 30),
      processesPerCase: Number(args.runs),
      results,
    },
    null,
    2,
  )}\n`,
);
