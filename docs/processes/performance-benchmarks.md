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

`--icon <plist>` opens a real icon sheet in the Icon FX and secondary color cases instead of the generated one. The file is only read.

The backend is a mock, so a UI case measures the frontend only: how long it takes from a change to the picture on screen, how many requests go out and how large they are, and how many pictures are shown while a slider is dragged. Headless Chromium draws in software, so the time one frame takes says little about a real window.

## Mass FX, Icon FX and the secondary color

- Rust cases `mass_fx_run_*` (a whole run), `mass_fx_preview_*` (the preview: cold, and each step of a dragged slider), `icon_fx_*` (Icon FX: a dragged slider, and the picture a save writes) and `mass_fx_style_sweep` (every option of the Layer Style dialog, digested). With `--packs` the same on every pack that has icons.
- A case named `*_shown`, `*_token` or `*_drawn` asks as the tool asks since tm2-022: without the pictures before the style, with a token in place of the sprites, with a save taking the drawing that is on the stage. The case without the suffix asks as the tool did before (both pictures, all sprites with every request, a second render for the save). Compare a `*_token` or `*_drawn` case with the case without the suffix: same digest, less work. A `*_shown` case has another digest, because the pictures that are left out are not in it.
- `mass_fx_style_sweep` draws through Icon FX. Since tm2-023 that draws every icon at its own size, so the digest differs from an older build where the icons include HD or low ones. With UHD icons only it is the same.
- UI cases `ui_massfx_*`, `ui_iconfx_*` and `ui_editor_secondary`. The mock answers the Icon FX command of the app before tm2-022 (`icon_fx_render_cmd`) and the one since (`icon_fx_draw_cmd`), so one script measures both builds. Since tm2-025 the effects are on the icon without Apply, so `ui_iconfx_undo` (a step of the style undone, until its picture is on the stage) took the place of `ui_iconfx_apply`; the other cases run on builds from before and after.
- The secondary color generator runs in Node, without a browser:

```
node scripts/perf/run-secondary-bench.mjs --out <results.json> [--packs <folder>] [--source <generator .ts>]
```

`--source` measures another version of the generator, for example a copy of the file from before the change. Equal digests mean every generated secondary is pixel for pixel the same.

## On a machine that other jobs use

A pass of one build followed by a pass of the other measures the other jobs: in tm2-022 a case whose code had not changed came out twice as slow in the second pass. Run the two builds in turns instead, one process each per case (`--bin`, `--dist` or `--source` with `--runs 1 --only <case>`), start a process only while the machine is quiet, and report the fastest sample next to the median. Keep a few cases whose code did not change in the run: their "speedup" shows how much the numbers move by themselves.

When you change a case, take new "before" numbers. Numbers from two versions of a case are not comparable.
