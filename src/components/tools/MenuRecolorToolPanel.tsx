import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { FolderInput, SlidersHorizontal } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  includesForRuleSet,
  isRuleSetId,
  overridesForIncluded,
  tagSprite,
  MENU_RECOLOR_RULE_SETS,
  normalizeOverride,
  type DiscoveredSprite,
  type MenuRecolorOptions,
  type MenuRecolorRuleSetId,
  type SpriteOverride,
} from "../../domain/menuRecolor";
import { identityRecipe, type ColorRecipe } from "../../domain/menuRecolorColor";
import {
  discoverMenuRecolorSprites,
  getMenuRecolorDefaultInput,
  loadMenuRecolorThumbs,
} from "../../services/tauriMenuRecolor";
import { isTauriRuntime } from "../../services/tauriOperations";
import {
  graphicsTierFromStem,
  type IconEditorGraphicsTier,
} from "../../utils/iconEditorGraphicsTier";
import { isAppSandboxPath } from "../../utils/pathDisplay";
import { isMobileShell } from "../../utils/platform";
import { ToolPackBackupField } from "./ToolPackBackupField";
import { PickFolderFn } from "./types";
import { ToolStatStrip } from "./chrome/ToolStatStrip";
import {
  FolderPathField,
  PillSlider,
  SegmentedControl,
  ToolCheckboxField,
  ToolPage,
  ToolSection,
  ToolSelectField,
  ToolTextField,
} from "./layout";
import { ioSummaryHint } from "./layout/ToolPathsSection";
import { formatHsvSummary } from "./hsvSlider";
import { MobileSheet } from "../mobile/MobileSheet";
import { MenuRecolorGrid } from "./menuRecolor/MenuRecolorGrid";
import { MenuRecolorChannels, type MenuRecolorMixerBand } from "./menuRecolor/MenuRecolorSliders";

const STANDALONE_SHEET_FILTER = "__standalone__";
const THUMB_BATCH = 160;

type MenuRecolorToolPanelProps = {
  inputDir: string;
  outputDir: string;
  options: MenuRecolorOptions;
  onInputDirChange: (value: string) => void;
  onOutputDirChange: (value: string) => void;
  onOptionsChange: (next: MenuRecolorOptions) => void;
  pickFolder: PickFolderFn;
  geometryDashFound: boolean;
  /** The input folder was sent here from the library, so the game's own sheets do not replace it. */
  keepInputDir?: boolean;
};

export function MenuRecolorToolPanel({
  inputDir,
  outputDir,
  options,
  onInputDirChange,
  onOutputDirChange,
  onOptionsChange,
  pickFolder,
  geometryDashFound,
  keepInputDir = false,
}: MenuRecolorToolPanelProps) {
  const { t } = useTranslation(["tools", "errors", "reports"]);
  const [sprites, setSprites] = useState<DiscoveredSprite[]>([]);
  const [discoverError, setDiscoverError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [sheetFilter, setSheetFilter] = useState("");
  const [graphicsFilter, setGraphicsFilter] = useState<IconEditorGraphicsTier | "all">("uhd");
  const [includedOnly, setIncludedOnly] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  const [draftRecipe, setDraftRecipe] = useState<ColorRecipe>(identityRecipe());
  const [channelSlot, setChannelSlot] = useState<HTMLElement | null>(null);
  /** Android bottom sheet currently open (mock `#mrHsvSheet` / filters sheet). */
  const [mobileSheet, setMobileSheet] = useState<"filters" | "color" | null>(null);
  const [mixerBand, setMixerBand] = useState<MenuRecolorMixerBand>("red");
  const [useCustomInput, setUseCustomInput] = useState(keepInputDir);
  const [resolvingDefault, setResolvingDefault] = useState(!keepInputDir);
  const anchorRef = useRef<string | null>(null);
  const optionsRef = useRef(options);
  optionsRef.current = options;
  const onOptionsChangeRef = useRef(onOptionsChange);
  onOptionsChangeRef.current = onOptionsChange;
  const tRef = useRef(t);
  tRef.current = t;
  const thumbsRef = useRef(thumbs);
  thumbsRef.current = thumbs;
  const pendingThumbs = useRef(new Set<string>());
  const thumbTimer = useRef<number | null>(null);
  const thumbInFlight = useRef(false);

  useLayoutEffect(() => {
    setChannelSlot(document.getElementById("tm-menu-recolor-channels"));
  }, []);

  useEffect(() => {
    if (useCustomInput) {
      setResolvingDefault(false);
      return;
    }
    if (!isTauriRuntime()) {
      setResolvingDefault(false);
      return;
    }
    let cancelled = false;
    setResolvingDefault(true);
    getMenuRecolorDefaultInput()
      .then((resolved) => {
        if (cancelled) {
          return;
        }
        if (resolved?.inputDir.trim()) {
          setGraphicsFilter(graphicsFilterForDefaultSheets(resolved.sheetStem));
          setDiscoverError(null);
          onInputDirChange(resolved.inputDir);
        } else if (geometryDashFound) {
          setDiscoverError(tRef.current("errors:geodeButtons.gameFilesNotFound"));
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setDiscoverError(
            err instanceof Error
              ? err.message
              : tRef.current("errors:geodeButtons.resolveDefaultInputFailed"),
          );
        }
      })
      .finally(() => {
        if (!cancelled) {
          setResolvingDefault(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [geometryDashFound, onInputDirChange, useCustomInput]);

  useEffect(() => {
    const trimmed = inputDir.trim();
    if (!trimmed) {
      setSprites([]);
      setThumbs({});
      setSelectedIds([]);
      pendingThumbs.current.clear();
      return;
    }
    if (!isTauriRuntime()) {
      setDiscoverError(tRef.current("menuRecolor.discoverFailed"));
      return;
    }
    let cancelled = false;
    setDiscoverError(null);
    discoverMenuRecolorSprites(trimmed)
      .then((list) => {
        if (cancelled) {
          return;
        }
        const tagged = list.map((sprite) => ({
          ...sprite,
          tags: tagSprite(sprite.relativePath, sprite.name, sprite.sheetStem),
        }));
        setSprites(tagged);
        const current = optionsRef.current;
        const includes = includesForRuleSet(tagged, current.ruleSet);
        onOptionsChangeRef.current({
          ...current,
          includes,
          overrides: overridesForIncluded(current.overrides, includes),
        });
      })
      .catch(() => {
        if (!cancelled) {
          setDiscoverError(tRef.current("menuRecolor.discoverFailed"));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [inputDir]);

  const flushThumbs = useCallback(async () => {
    const dir = inputDir.trim();
    if (!dir || thumbInFlight.current) {
      return;
    }
    const ids = [...pendingThumbs.current].filter((id) => !thumbsRef.current[id]).slice(0, THUMB_BATCH);
    if (ids.length === 0) {
      return;
    }
    for (const id of ids) {
      pendingThumbs.current.delete(id);
    }
    thumbInFlight.current = true;
    try {
      const loaded = await loadMenuRecolorThumbs(dir, ids);
      setThumbs((current) => {
        const next = { ...current };
        for (const thumb of loaded) {
          next[thumb.id] = thumb.dataUrl;
        }
        return next;
      });
    } catch {
      // Visible tiles stay blank until the next scroll asks again.
      for (const id of ids) {
        pendingThumbs.current.add(id);
      }
    } finally {
      thumbInFlight.current = false;
      if (pendingThumbs.current.size > 0) {
        void flushThumbs();
      }
    }
  }, [inputDir]);

  const onNeedThumbs = useCallback(
    (ids: string[]) => {
      let added = false;
      for (const id of ids) {
        if (!thumbsRef.current[id] && !pendingThumbs.current.has(id)) {
          pendingThumbs.current.add(id);
          added = true;
        }
      }
      if (!added) {
        return;
      }
      if (thumbTimer.current !== null) {
        window.clearTimeout(thumbTimer.current);
      }
      // First paint: flush ASAP; coalesce bursts with a short debounce.
      thumbTimer.current = window.setTimeout(() => {
        thumbTimer.current = null;
        void flushThumbs();
      }, thumbInFlight.current ? 24 : 0);
    },
    [flushThumbs],
  );

  useEffect(() => {
    if (selectedIds.length === 0) {
      return;
    }
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Element)) {
        return;
      }
      if (
        target.closest(".tm-menu-recolor-grid") ||
        target.closest(".tm-menu-recolor-channels") ||
        target.closest("#tm-menu-recolor-channels") ||
        target.closest(".tm-menu-recolor-rail-tabs") ||
        target.closest(".tm-m-sheet-btn") ||
        target.closest(".tm-m-sheet-root")
      ) {
        return;
      }
      setSelectedIds([]);
      anchorRef.current = null;
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => document.removeEventListener("pointerdown", onPointerDown, true);
  }, [selectedIds.length]);

  const sheetStems = useMemo(() => {
    const stems = new Set<string>();
    for (const sprite of sprites) {
      if (sprite.sheetStem) {
        stems.add(sprite.sheetStem);
      }
    }
    return [...stems].sort();
  }, [sprites]);

  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase();
    return sprites.filter((sprite) => {
      if (query && !sprite.name.toLowerCase().includes(query)) {
        return false;
      }
      if (sheetFilter === STANDALONE_SHEET_FILTER) {
        if (sprite.sheetStem != null) {
          return false;
        }
      } else if (sheetFilter && sprite.sheetStem !== sheetFilter) {
        return false;
      }
      if (graphicsFilter !== "all" && spriteGraphicsTier(sprite) !== graphicsFilter) {
        return false;
      }
      if (includedOnly && !options.includes[sprite.id]) {
        return false;
      }
      return true;
    });
  }, [graphicsFilter, includedOnly, options.includes, search, sheetFilter, sprites]);

  const counts = useMemo(() => {
    let included = 0;
    for (const sprite of sprites) {
      if (options.includes[sprite.id]) {
        included += 1;
      }
    }
    return { total: sprites.length, included, excluded: sprites.length - included };
  }, [options.includes, sprites]);

  const onRuleSet = (value: string) => {
    if (!isRuleSetId(value)) {
      return;
    }
    const includes = includesForRuleSet(sprites, value);
    setSelectedIds((current) => current.filter((id) => includes[id]));
    onOptionsChange({
      ...options,
      ruleSet: value,
      includes,
      overrides: overridesForIncluded(options.overrides, includes),
    });
  };

  const onGlobalRecipe = (recipe: ColorRecipe) => {
    onOptionsChange({ ...options, recipe });
  };

  const commitOverride = (override: SpriteOverride, ids: readonly string[]) => {
    const overrides = { ...options.overrides };
    const normalized = normalizeOverride(override);
    for (const id of ids) {
      if (!options.includes[id] || normalized.mode === "inherit") {
        delete overrides[id];
      } else {
        overrides[id] = normalized;
      }
    }
    onOptionsChange({ ...options, overrides });
  };

  const onSelect = (
    id: string,
    event: { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean },
  ) => {
    const order = filtered.map((sprite) => sprite.id);
    if (event.shiftKey && anchorRef.current) {
      const start = order.indexOf(anchorRef.current);
      const end = order.indexOf(id);
      if (start >= 0 && end >= 0) {
        const [from, to] = start < end ? [start, end] : [end, start];
        setSelectedIds(order.slice(from, to + 1));
        setDraftRecipe(optionsRef.current.recipe);
        return;
      }
    }
    if (event.ctrlKey || event.metaKey) {
      setSelectedIds((current) =>
        current.includes(id) ? current.filter((item) => item !== id) : [...current, id],
      );
      anchorRef.current = id;
      return;
    }
    setSelectedIds([id]);
    anchorRef.current = id;
    if (!options.includes[id]) {
      return;
    }
    const existing = options.overrides[id];
    const recipe = existing?.mode === "custom" ? existing.recipe : options.recipe;
    setDraftRecipe(recipe);
    commitOverride({ mode: "custom", recipe }, [id]);
  };

  const onOverrideRecipe = (recipe: ColorRecipe) => {
    setDraftRecipe(recipe);
    const ids = selectedIds.filter((id) => options.includes[id]);
    if (ids.length > 0) {
      commitOverride({ mode: "custom", recipe }, ids);
    }
  };

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const includedSelectedIds = selectedIds.filter((id) => options.includes[id]);
  const selectedOverride =
    includedSelectedIds.length === 1 ? options.overrides[includedSelectedIds[0]] : undefined;
  const sliderRecipe =
    includedSelectedIds.length === 0
      ? options.recipe
      : selectedOverride?.mode === "custom"
        ? selectedOverride.recipe
        : draftRecipe;
  const onSliderRecipe = (recipe: ColorRecipe) => {
    if (includedSelectedIds.length > 0) {
      onOverrideRecipe(recipe);
      return;
    }
    onGlobalRecipe(recipe);
  };
  const channels = (
    <>
      <MenuRecolorChannels
        recipe={sliderRecipe}
        onRecipeChange={onSliderRecipe}
        selectedCount={includedSelectedIds.length}
      />
    </>
  );

  const pickInputFolder: PickFolderFn = (assign, folderOptions) =>
    pickFolder((path) => {
      setUseCustomInput(true);
      assign(path);
    }, { ...folderOptions, importToSandbox: false });

  const statusNotes = (
    <>
      {discoverError ? <p className="tm-tool-section-note">{discoverError}</p> : null}
      {resolvingDefault ? (
        <p className="tm-tool-section-note">{t("menuRecolor.resolvingDefaultSheet")}</p>
      ) : null}
      {!resolvingDefault && !inputDir.trim() ? (
        <p className="tm-tool-section-note">{t("menuRecolor.discoverEmpty")}</p>
      ) : null}
      {inputDir.trim() && !discoverError && sprites.length === 0 ? (
        <p className="tm-tool-section-note">{t("menuRecolor.discoverNone")}</p>
      ) : null}
    </>
  );
  const inputField = (
    <FolderPathField
      label={t("common.inputDirectory")}
      value={inputDir}
      onChange={(value) => {
        setUseCustomInput(true);
        onInputDirChange(value);
      }}
      pickFolder={pickInputFolder}
      placeholder={
        resolvingDefault ? t("menuRecolor.resolvingDefaultSheet") : "C:/path/to/texturepack"
      }
      sandboxImported={isAppSandboxPath(inputDir)}
      onBrowse={(path) => {
        setUseCustomInput(true);
        onInputDirChange(path);
        if (!outputDir.trim()) {
          onOutputDirChange(path);
        }
      }}
    />
  );
  const outputField = (
    <FolderPathField
      label={t("common.outputDirectory")}
      value={outputDir}
      onChange={onOutputDirChange}
      pickFolder={(assign, folderOptions) =>
        pickFolder(assign, { ...folderOptions, importToSandbox: false })
      }
      placeholder="C:/path/to/output"
      sandboxImported={isAppSandboxPath(outputDir)}
    />
  );
  const sheetFilterOptions = [
    { value: "", label: t("menuRecolor.allSheets") },
    { value: STANDALONE_SHEET_FILTER, label: t("menuRecolor.standalonePngs") },
    ...sheetStems.map((stem) => ({ value: stem, label: stem })),
  ];
  const graphicsOptions = [
    { value: "all", label: t("menuRecolor.graphicsAll") },
    { value: "low", label: t("menuRecolor.graphicsLow") },
    { value: "hd", label: t("menuRecolor.graphicsMedium") },
    { value: "uhd", label: t("menuRecolor.graphicsHigh") },
  ];
  const onGraphicsFilter = (value: string) => {
    if (value === "all" || value === "low" || value === "hd" || value === "uhd") {
      setGraphicsFilter(value);
    }
  };
  const grid = (
    <MenuRecolorGrid
      key={inputDir}
      sprites={filtered}
      thumbs={thumbs}
      includes={options.includes}
      overrides={options.overrides}
      globalRecipe={options.recipe}
      selectedIds={selectedSet}
      onToggleInclude={(id, included) => {
        const includes = { ...options.includes, [id]: included };
        if (!included) {
          setSelectedIds((current) => current.filter((item) => item !== id));
        }
        onOptionsChange({
          ...options,
          includes,
          overrides: overridesForIncluded(options.overrides, includes),
        });
      }}
      onSelect={onSelect}
      onNeedThumbs={onNeedThumbs}
      includeLabel={t("menuRecolor.include")}
      badgeLabel={(override) => overrideBadge(t, override)}
    />
  );

  if (!isMobileShell()) {
    // PC (mock `.ws-recolor`): stat strip, Source & Output, then the sprite grid
    // with its filters. The include rules and the live HSV color mixer sit in the
    // rail's Channels tab (portaled into #tm-menu-recolor-channels by App.tsx).
    const railChannels = (
      <div className="tm-mr-rail">
        <span className="tm-fld-lab">{t("menuRecolor.settings")}</span>
        <div className="tm-mr-rules" role="radiogroup" aria-label={t("menuRecolor.settings")}>
          {MENU_RECOLOR_RULE_SETS.map((id) => {
            const on = options.ruleSet === id;
            return (
              <button
                key={id}
                type="button"
                role="radio"
                aria-checked={on}
                className={`tm-btn tm-btn--sm${on ? " tm-btn-primary" : ""}`}
                onClick={() => onRuleSet(id)}
              >
                {ruleSetLabel(t, id)}
              </button>
            );
          })}
        </div>
        {channels}
      </div>
    );
    return (
      <ToolPage accent="cyan" wide className="tm-mr-pc">
        <ToolStatStrip
          stats={[
            { label: t("reports:stats.in"), value: inputDir },
            { label: t("reports:stats.out"), value: outputDir },
            {
              label: t("reports:stats.sprites"),
              value: counts.total > 0 ? `${counts.included} / ${counts.total}` : null,
            },
          ]}
        />
        <ToolSection
          className="tm-mr-source"
          title={t("common.sourceAndOutput")}
          subtitle={t("menuRecolor.sourceDescription")}
          columns={2}
        >
          {inputField}
          {outputField}
          <ToolPackBackupField outputDir={outputDir} />
        </ToolSection>
        <ToolSection
          className="tm-mr-grid"
          title={t("menuRecolor.grid")}
          subtitle={t("menuRecolor.gridDescription")}
        >
          <div className="tm-mr-filters">
            <ToolSelectField
              className="tm-menu-recolor-sheet-filter"
              selectClassName="tm-menu-recolor-sheet-select"
              menuClassName="tm-menu-recolor-sheet-menu"
              label={t("menuRecolor.sheetFilter")}
              value={sheetFilter}
              options={sheetFilterOptions}
              onChange={setSheetFilter}
            />
            <ToolSelectField
              variant="segmented"
              label={t("menuRecolor.graphicsFilter")}
              value={graphicsFilter}
              options={graphicsOptions}
              onChange={onGraphicsFilter}
            />
            <ToolTextField
              className="tm-menu-recolor-search"
              label={t("menuRecolor.search")}
              value={search}
              placeholder={t("menuRecolor.searchPlaceholder")}
              onChange={setSearch}
            />
          </div>
          <div className="tm-mr-gridbar">
            <ToolCheckboxField
              label={t("menuRecolor.includedOnly")}
              checked={includedOnly}
              onChange={setIncludedOnly}
            />
            <div className="tm-menu-recolor-chips">
              <span>{t("menuRecolor.countTotal", { count: counts.total })}</span>
              <span>{t("menuRecolor.countIncluded", { count: counts.included })}</span>
              <span>{t("menuRecolor.countExcluded", { count: counts.excluded })}</span>
            </div>
          </div>
          {statusNotes}
          {grid}
        </ToolSection>
        {channelSlot ? createPortal(railChannels, channelSlot) : null}
      </ToolPage>
    );
  }

  // Android (mock `menuRecolor` page): status line, collapsed I/O, Search, a Filters row,
  // the sprite grid, then the Color row. Filters and Color open bottom sheets; the Color
  // sheet keeps the include rules, Sprite override and Reset in its first fold.
  const overrideIds = includedSelectedIds;
  const overrideMode = selectedOverride?.mode ?? "inherit";
  const setOverrideMode = (mode: SpriteOverride["mode"]) => {
    if (overrideIds.length === 0) {
      return;
    }
    switch (mode) {
      case "inherit":
      case "off":
        commitOverride({ mode }, overrideIds);
        return;
      case "strength":
        commitOverride(
          { mode: "strength", amount: selectedOverride?.mode === "strength" ? selectedOverride.amount : 1 },
          overrideIds,
        );
        return;
      case "custom":
        commitOverride({ mode: "custom", recipe: draftRecipe }, overrideIds);
        return;
      default: {
        const neverMode: never = mode;
        return neverMode;
      }
    }
  };
  const sheetFilterLabel =
    sheetFilterOptions.find((option) => option.value === sheetFilter)?.label ?? t("menuRecolor.allSheets");
  const graphicsLabel =
    graphicsOptions.find((option) => option.value === graphicsFilter)?.label ?? t("menuRecolor.graphicsAll");
  const firstSelected = selectedIds.length > 0 ? sprites.find((sprite) => sprite.id === selectedIds[0]) : undefined;
  const mobileStatus = firstSelected
    ? [t("menuRecolor.selectedCount", { count: selectedIds.length }), firstSelected.name].join(" · ")
    : undefined;
  const ruleRow = (
    <div className="tm-fld">
      <span className="tm-fld-lab">{t("menuRecolor.settings")}</span>
      <div className="tm-m-hscroll" role="radiogroup" aria-label={t("menuRecolor.settings")}>
        {MENU_RECOLOR_RULE_SETS.map((id) => {
          const on = options.ruleSet === id;
          return (
            <button
              key={id}
              type="button"
              role="radio"
              aria-checked={on}
              className={`tm-btn${on ? " tm-btn-primary" : " tm-btn-ghost"}`}
              onClick={() => onRuleSet(id)}
            >
              {ruleSetLabel(t, id)}
            </button>
          );
        })}
      </div>
    </div>
  );
  const overrideRow = (
    <div className="tm-fld">
      <span className="tm-fld-lab">{t("menuRecolor.spriteOverride")}</span>
      <SegmentedControl
        value={overrideMode}
        options={(["inherit", "off", "strength", "custom"] as const).map((mode) => ({
          value: mode,
          label: overrideBadge(t, { mode } as SpriteOverride),
        }))}
        onChange={(value: string) => setOverrideMode(value as SpriteOverride["mode"])}
        disabled={overrideIds.length === 0}
        aria-label={t("menuRecolor.spriteOverride")}
      />
      {selectedOverride?.mode === "strength" ? (
        <PillSlider
          label={t("menuRecolor.overrideStrength")}
          min={0}
          max={100}
          step={5}
          value={Math.round(selectedOverride.amount * 100)}
          valueText={`${Math.round(selectedOverride.amount * 100)}%`}
          onChange={(value: number) => commitOverride({ mode: "strength", amount: value / 100 }, overrideIds)}
        />
      ) : null}
      {overrideIds.length === 0 ? <span className="tm-fld-hint">{t("menuRecolor.noSelection")}</span> : null}
    </div>
  );
  return (
    <ToolPage accent="cyan" wide className="tm-mr-m">
      <ToolStatStrip stats={[]} mobileStatus={mobileStatus} />
      <ToolSection
        title={t("common.sourceAndOutput")}
        icon={FolderInput}
        collapsible="closed"
        hint={ioSummaryHint(inputDir, outputDir)}
      >
        {inputField}
        {outputField}
      </ToolSection>
      <ToolPackBackupField outputDir={outputDir} />
      <ToolTextField
        className="tm-menu-recolor-search"
        label={t("menuRecolor.search")}
        value={search}
        placeholder={t("menuRecolor.searchPlaceholder")}
        onChange={setSearch}
      />
      <button
        type="button"
        className="tm-m-sheet-btn"
        aria-haspopup="dialog"
        onClick={() => setMobileSheet("filters")}
      >
        <span>{t("menuRecolor.filters")}</span>
        <span>{`${sheetFilterLabel} · ${graphicsLabel} ›`}</span>
      </button>
      <ToolSection
        className="tm-mr-grid"
        title={t("menuRecolor.grid")}
        subtitle={t("menuRecolor.countTotal", { count: counts.total })}
        icon={SlidersHorizontal}
      >
        {statusNotes}
        {grid}
      </ToolSection>
      <button
        type="button"
        className="tm-m-sheet-btn"
        aria-haspopup="dialog"
        onClick={() => setMobileSheet("color")}
      >
        <span>{t("common.color")}</span>
        <span>{t("common.hsvSummary", { values: formatHsvSummary(sliderRecipe.bands[mixerBand]) })}</span>
      </button>

      <MobileSheet
        history
        open={mobileSheet === "filters"}
        onClose={() => setMobileSheet(null)}
        kicker={t("navigation:tools.menuRecolor.label")}
        title={t("menuRecolor.filters")}
        className="tm-acc-cyan"
      >
        <span className="tm-fld-lab">{t("menuRecolor.sheetFilter")}</span>
        <div className="tm-m-choice-list" role="radiogroup" aria-label={t("menuRecolor.sheetFilter")}>
          {sheetFilterOptions.map((option) => (
            <button
              key={option.value || "all"}
              type="button"
              role="radio"
              aria-checked={option.value === sheetFilter}
              className={`tm-m-choice${option.value === sheetFilter ? " is-on" : ""}`}
              onClick={() => setSheetFilter(option.value)}
            >
              <span className="tm-m-choice-label">{option.label}</span>
            </button>
          ))}
        </div>
        <ToolSelectField
          variant="segmented"
          label={t("menuRecolor.graphicsFilter")}
          value={graphicsFilter}
          options={graphicsOptions}
          onChange={onGraphicsFilter}
        />
        <ToolCheckboxField
          label={t("menuRecolor.includedOnly")}
          checked={includedOnly}
          onChange={setIncludedOnly}
        />
      </MobileSheet>

      <MobileSheet
        history
        open={mobileSheet === "color"}
        onClose={() => setMobileSheet(null)}
        kicker={t("navigation:tools.menuRecolor.label")}
        title={t("common.color")}
        className="tm-acc-cyan tm-hsv-sheet"
      >
        <MenuRecolorChannels
          recipe={sliderRecipe}
          onRecipeChange={onSliderRecipe}
          selectedCount={includedSelectedIds.length}
          band={mixerBand}
          onBandChange={setMixerBand}
          sheetExtras={
            <>
              {ruleRow}
              {overrideRow}
            </>
          }
        />
      </MobileSheet>
    </ToolPage>
  );
}

function graphicsFilterForDefaultSheets(sheetStem: string): IconEditorGraphicsTier | "all" {
  const stems = sheetStem
    .split(",")
    .map((stem) => stem.trim())
    .filter((stem) => stem.length > 0);
  if (stems.length === 0) {
    return "uhd";
  }
  const tiers = new Set(stems.map(graphicsTierFromStem));
  if (tiers.size === 1) {
    const [tier] = tiers;
    return tier ?? "uhd";
  }
  return "all";
}

function spriteGraphicsTier(sprite: DiscoveredSprite): IconEditorGraphicsTier {
  if (sprite.sheetStem) {
    return graphicsTierFromStem(sprite.sheetStem);
  }
  return graphicsTierFromStem(sprite.name.replace(/\.png$/i, ""));
}

function ruleSetLabel(t: (key: string) => string, id: MenuRecolorRuleSetId): string {
  switch (id) {
    case "menuChrome":
      return t("menuRecolor.ruleMenuChrome");
    case "symbols":
      return t("menuRecolor.ruleSymbols");
    case "facesOnly":
      return t("menuRecolor.ruleFacesOnly");
    case "fonts":
      return t("menuRecolor.ruleFonts");
    case "editor":
      return t("menuRecolor.ruleEditor");
    case "shop":
      return t("menuRecolor.ruleShop");
    case "gauntlets":
      return t("menuRecolor.ruleGauntlets");
    case "objects":
      return t("menuRecolor.ruleObjects");
    case "effects":
      return t("menuRecolor.ruleEffects");
    case "icons":
      return t("menuRecolor.ruleIcons");
    case "geode":
      return t("menuRecolor.ruleGeode");
    case "logos":
      return t("menuRecolor.ruleLogos");
    case "exceptIcons":
      return t("menuRecolor.ruleExceptIcons");
    default: {
      const neverId: never = id;
      return neverId;
    }
  }
}

function overrideBadge(t: (key: string) => string, override: SpriteOverride | undefined): string {
  const mode = override?.mode ?? "inherit";
  switch (mode) {
    case "inherit":
      return t("menuRecolor.overrideInherit");
    case "off":
      return t("menuRecolor.overrideOff");
    case "strength":
      return t("menuRecolor.overrideStrength");
    case "custom":
      return t("menuRecolor.overrideCustom");
    default: {
      const neverMode: never = mode;
      return neverMode;
    }
  }
}
