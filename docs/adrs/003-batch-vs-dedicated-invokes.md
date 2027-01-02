# ADR 003 — Batch `run_operation` vs dedicated invokes

An earlier draft index called this ADR 006. The filename number is the id.

- Status: accepted
- Date: 2026-09-04
- Deciders: visible in `App.tsx` + `src/services/*` + `src-tauri/src/lib.rs`

## Context

Some tools are folder-in/folder-out batch jobs with a shared progress/report rail. Others are interactive editors or installers with their own UX and events.

## Options

1. Route every tool through one `run_operation` pipeline.
2. Keep a shared batch pipeline for sheet/pack transform tools, and dedicated Tauri commands for Icon Editor, Particle Editor, Pack Installer (and previews).

## Decision

We chose option 2. Batch tools go through `tauriOperations` / `executor`. Interactive tools use dedicated wrappers. Geode Buttons is hybrid (preview dedicated; generate via batch Run).

## Code anchors

- `src/services/tauriOperations.ts` (`runOperation`) — `ADR-003: batch run_operation vs dedicated invokes. See docs/adrs/003-batch-vs-dedicated-invokes.md`
- `src/App.tsx` (`executeSelectedOperation`) — `ADR-003: batch run_operation vs dedicated invokes. See docs/adrs/003-batch-vs-dedicated-invokes.md`
- `src/App.tsx` (`showOperationAndReport`) — `ADR-003: batch run_operation vs dedicated invokes. See docs/adrs/003-batch-vs-dedicated-invokes.md`
- `src-tauri/src/lib.rs` (`invoke_handler`) — `ADR-003: batch run_operation vs dedicated invokes. See docs/adrs/003-batch-vs-dedicated-invokes.md`
- `src-tauri/src/menu_maker_commands.rs` (module) — `ADR-003: Menu Maker is an interactive tool with dedicated invokes, not a batch operation. See docs/adrs/003-batch-vs-dedicated-invokes.md`
- `src/services/tauriMenuMaker.ts` (module) — `ADR-003: Menu Maker is an interactive tool with dedicated invokes, not a batch operation. See docs/adrs/003-batch-vs-dedicated-invokes.md`
- `src/components/tools/MenuMakerToolPanel.tsx` (`MenuMakerToolPanel`) — `ADR-003: Menu Maker is an interactive tool with dedicated invokes, not a batch operation. See docs/adrs/003-batch-vs-dedicated-invokes.md`
- `src-tauri/src/font_maker_commands.rs` (module) — `ADR-003: Font Maker is an interactive tool with dedicated invokes, not a batch operation. See docs/adrs/003-batch-vs-dedicated-invokes.md`
- `src/services/tauriFontMaker.ts` (module) — `ADR-003: Font Maker is an interactive tool with dedicated invokes, not a batch operation. See docs/adrs/003-batch-vs-dedicated-invokes.md`
- `src/components/tools/FontMakerToolPanel.tsx` (`FontMakerToolPanel`) — `ADR-003: Font Maker is an interactive tool with dedicated invokes, not a batch operation. See docs/adrs/003-batch-vs-dedicated-invokes.md`
- `src-tauri/src/audio_commands.rs` (module) — `ADR-003: the Audio tool is an interactive editor with dedicated invokes, not a batch operation. See docs/adrs/003-batch-vs-dedicated-invokes.md`
- `src/services/tauriAudio.ts` (module) — `ADR-003: the Audio tool is an interactive editor with dedicated invokes, not a batch operation. See docs/adrs/003-batch-vs-dedicated-invokes.md`
- `src/components/tools/AudioToolPanel.tsx` (`AudioToolPanel`) — `ADR-003: an interactive editor with dedicated invokes, not a batch operation. See docs/adrs/003-batch-vs-dedicated-invokes.md`
- `src-tauri/src/showcase_commands.rs` (module), `src/services/tauriShowcase.ts` (module), `src/components/tools/ShowcaseToolPanel.tsx` (`ShowcaseToolPanel`) — `ADR-003: Showcase is an interactive tool with dedicated invokes, not a batch operation. See docs/adrs/003-batch-vs-dedicated-invokes.md`

## Consequences

- Good: progress/report UI stays simple for batch jobs; editors are not forced into the operation rail.
- Bad / follow-up: agents must check which path a tool uses before wiring progress or cancel.
- What the next agent should not redo: move Pack Installer or Icon Editor onto the shared report rail without an explicit UX decision.
