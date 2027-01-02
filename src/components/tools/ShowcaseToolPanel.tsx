import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  showcaseCounts,
  type ShowcaseOptions,
  type ShowcasePreview,
  type ShowcaseState,
  type ShowcaseSummary,
} from "../../domain/showcase";
import { useLatestOnly } from "../../hooks/useLatestOnly";
import { previewShowcase } from "../../services/tauriShowcase";
import { ToolPage } from "./layout";
import { ExportBar } from "./showcase/ExportBar";
import { isShowcaseCancelled, showcaseErrorText, showcaseLabels } from "./showcase/messages";
import { OptionSections } from "./showcase/OptionSections";
import { PackSection } from "./showcase/PackSection";
import { ShowcaseStage } from "./showcase/ShowcaseStage";
import { useShowcasePack } from "./showcase/useShowcasePack";
import type { PickFolderFn } from "./types";

type ShowcaseToolPanelProps = {
  state: ShowcaseState;
  onStateChange: (next: (current: ShowcaseState) => ShowcaseState) => void;
  pickFolder: PickFolderFn;
  onOpenSettings: () => void;
};

/** A picture that takes longer than this is shown as being drawn. */
const BUSY_AFTER_MS = 200;

type Shown = { summary: ShowcaseSummary; preview: ShowcasePreview | null; error: string | null };

/**
 * Showcase (tm2-036): one clean picture of what a pack changes, to publish with the pack. The
 * engine reads the pack, leaves out what looks as in the game, and draws every preview and every
 * exported file with the same code, so the preview is the picture.
 *
 * ADR-003: Showcase is an interactive tool with dedicated invokes, not a batch operation.
 * See docs/adrs/003-batch-vs-dedicated-invokes.md
 * ADR-004: desktop only, as Menu Maker is. See docs/adrs/004-menu-maker-desktop-only-engine.md
 */
export function ShowcaseToolPanel({
  state,
  onStateChange,
  pickFolder,
  onOpenSettings,
}: ShowcaseToolPanelProps) {
  const { t, i18n } = useTranslation("tools");
  const { packDir, options } = state;
  const { queue, busy } = useLatestOnly(BUSY_AFTER_MS);
  const [shown, setShown] = useState<Shown | null>(null);

  const setOptions = useCallback(
    (change: Partial<ShowcaseOptions>): void =>
      onStateChange((current) => ({ ...current, options: { ...current.options, ...change } })),
    [onStateChange],
  );
  const setPackDir = useCallback(
    (dir: string): void => onStateChange((current) => ({ ...current, packDir: dir })),
    [onStateChange],
  );

  const onRead = (summary: ShowcaseSummary): void => {
    onStateChange((current) =>
      // The words the user typed stay when the same pack is read again.
      current.filledFor === current.packDir
        ? current
        : {
            ...current,
            filledFor: current.packDir,
            options: {
              ...current.options,
              title: summary.name,
              byline: summary.author ? t("showcase.text.bylineOf", { author: summary.author }) : "",
            },
          },
    );
  };
  const { pack, stop, readAgain } = useShowcasePack(packDir, onRead);
  const summary = pack.status === "ready" ? pack.summary : null;
  const isEmpty = summary !== null && Object.values(showcaseCounts(summary)).every((count) => count === 0);

  const language = i18n.language;
  const request = useMemo(
    () => ({ ...options, labels: showcaseLabels(t) }),
    // `t` is another function in another language, and may be one on any render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [options, language],
  );

  useEffect(() => {
    if (!summary || isEmpty) {
      queue.drop();
      return;
    }
    queue.ask(async () => {
      const answer = await previewShowcase(request);
      // A picture of the pack before this one comes too late.
      setShown((last) => {
        const previous = last?.summary === summary ? last.preview : null;
        return answer.ok
          ? { summary, preview: answer.value, error: null }
          : { summary, preview: previous, error: answer.error };
      });
    });
  }, [summary, isEmpty, request, queue]);

  const current = shown && shown.summary === summary ? shown : null;
  const preview = current?.preview ?? null;
  const message = summary
    ? isEmpty
      ? t(summary.compared ? "showcase.preview.nothingChanged" : "showcase.preview.nothingFound")
      : null
    : pack.status === "reading"
      ? t("showcase.pack.reading")
      : pack.status === "failed" && !isShowcaseCancelled(pack.error)
        ? t("showcase.preview.notRead")
        : t("showcase.preview.choosePack");

  return (
    <ToolPage accent="amber" className="tm-sc">
      <div className="tm-sc-body" data-testid="showcase" data-pack={pack.status}>
        <div className="tm-sc-options">
          <PackSection
            packDir={packDir}
            onPackDirChange={setPackDir}
            pickFolder={pickFolder}
            pack={pack}
            onStop={stop}
            onReadAgain={readAgain}
            onOpenSettings={onOpenSettings}
          />
          <OptionSections
            options={options}
            onChange={setOptions}
            summary={summary}
            lacksPackBackground={preview?.lacksPackBackground ?? false}
          />
        </div>
        <ShowcaseStage
          preview={preview}
          busy={busy}
          error={current?.error ? showcaseErrorText(t, current.error) : null}
          message={message}
          title={options.title || summary?.name || ""}
        >
          <ExportBar
            sizes={message === null ? (preview?.sizes ?? []) : []}
            options={request}
            packName={summary?.name ?? ""}
          />
        </ShowcaseStage>
      </div>
    </ToolPage>
  );
}
