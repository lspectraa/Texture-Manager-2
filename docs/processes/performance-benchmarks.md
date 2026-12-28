# Performance benchmarks

Run these before and after a change that is meant to make the app faster. Take the "before" numbers first, on code without the change. Use the same machine, scratch folder and arguments for both runs. They are not part of `npm test`, `cargo test` or CI.

## Rust side

```
node scripts/perf/run-rust-bench.mjs --dir <scratch> --out <results.json>
```

The cases are in `src-tauri/src/core/perf_bench/` as `#[ignore]`d tests, because the `core` module is private. The runner builds a release test binary, generates fixtures in `<scratch>` once, and starts one new process per case and run. It prints the median, minimum and maximum time, the peak memory (Linux only) and a digest of the output.

Equal digests before and after mean the result is the same: decoded pixels, plist and JSON bytes, file names. A changed digest is a behavior change, not a speedup.

Several digests in one row mean the output differs from run to run. Set `TM_PERF_DIGEST_LIST=<file>` and use `--only` on that case to get one line per output file, then compare the files.

- `--only name,name` runs the cases whose name contains one of the values.
- `--runs 5` is the number of processes per case.
- `--bin <file>` reuses a test binary. Keep a copy of the "before" binary to run both versions back to back.
- `--packs <folder>` runs the per-pack cases on real texture packs: one sub-folder per pack, original archives in `_archives/`. The folder is only read; the runner works on copies in `<scratch>`. The test returns at once when the folder does not exist. Never commit files from it.

The runner points `TM_GAME_FILES_DIR` and `TM_GEOMETRY_DASH_DIR` into `<scratch>`, so it does not touch a real install.

## Frontend

```
npm run build
node scripts/perf/run-ui-bench.mjs --out <results.json>
```

This loads `dist/` in headless Chromium with a mocked backend (`scripts/perf/ui-mock.mjs`) and reports main-thread, script, and style and layout time for each case. `--dist <folder>` measures another build. `--shots <folder>` saves one screenshot per case to compare the look of two builds. `--profile` prints the script time per function; use it with a build made by `npx vite build --minify false`, and do not compare its times with a normal run. `--browser <file>` uses an installed Chromium instead of the one Playwright expects. Chromium is close to WebView2 on Windows. It is not WebKit, so check macOS and Linux in the real app.

When you change a case, take new "before" numbers. Numbers from two versions of a case are not comparable.
