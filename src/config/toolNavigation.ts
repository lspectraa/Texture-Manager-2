import type { LucideIcon } from "lucide-react";
import {
  AudioLines,
  FileOutput,
  GalleryVerticalEnd,
  GitBranch,
  Image,
  Layers,
  Layers2,
  LayoutGrid,
  Maximize2,
  PackageOpen,
  RefreshCw,
  Scissors,
  Shuffle,
  Palette,
  Sparkles,
  Type,
  Wand2,
  WandSparkles,
  Wind,
} from "lucide-react";

export type AppToolId =
  | "iconEditor"
  | "splitter"
  | "merger"
  | "porter"
  | "randomizer"
  | "massFx"
  | "audio"
  | "glowMaker"
  | "convertToNewVersion"
  | "geodeButtons"
  | "menuRecolor"
  | "menuMaker"
  | "fontMaker"
  | "texturePackInstaller"
  | "particleEditor"
  | "upscaler"
  | "showcase";

export type ToolAccent = "sky" | "violet" | "mint" | "amber" | "rose" | "cyan";

export type ToolNavEntry = {
  id: AppToolId;
  label: string;
  shortLabel?: string;
  /** PC dock label (SPEC §5.1 short names); falls back to `label`. */
  dockLabel?: string;
  description: string;
  icon: LucideIcon;
  featured?: boolean;
  upcoming?: boolean;
};

export type ToolNavSection = {
  id: string;
  title: string;
  subtitle: string;
  icon: LucideIcon;
  accent: ToolAccent;
  tools: ToolNavEntry[];
};

export const TOOL_NAV_SECTIONS: ReadonlyArray<ToolNavSection> = [
  {
    id: "design",
    title: "sections.design.title",
    subtitle: "sections.design.subtitle",
    icon: Wand2,
    accent: "cyan",
    tools: [
      {
        id: "iconEditor",
        label: "tools.iconEditor.label",
        description: "tools.iconEditor.description",
        icon: Image,
        featured: true,
      },
      {
        id: "glowMaker",
        label: "tools.glowMaker.label",
        description: "tools.glowMaker.description",
        icon: WandSparkles,
      },
      {
        id: "geodeButtons",
        label: "tools.geodeButtons.label",
        shortLabel: "tools.geodeButtons.shortLabel",
        description: "tools.geodeButtons.description",
        icon: Sparkles,
      },
      {
        id: "menuRecolor",
        label: "tools.menuRecolor.label",
        shortLabel: "tools.menuRecolor.shortLabel",
        description: "tools.menuRecolor.description",
        icon: Palette,
      },
      {
        id: "menuMaker",
        label: "tools.menuMaker.label",
        shortLabel: "tools.menuMaker.shortLabel",
        description: "tools.menuMaker.description",
        icon: LayoutGrid,
      },
      {
        id: "fontMaker",
        label: "tools.fontMaker.label",
        shortLabel: "tools.fontMaker.shortLabel",
        description: "tools.fontMaker.description",
        icon: Type,
      },
      {
        id: "particleEditor",
        label: "tools.particleEditor.label",
        dockLabel: "tools.particleEditor.shortLabel",
        description: "tools.particleEditor.description",
        icon: Wind,
      },
    ],
  },
  {
    id: "sheets",
    title: "sections.sheets.title",
    subtitle: "sections.sheets.subtitle",
    icon: Layers,
    accent: "sky",
    tools: [
      {
        id: "splitter",
        label: "tools.splitter.label",
        description: "tools.splitter.description",
        icon: Scissors,
      },
      {
        id: "merger",
        label: "tools.merger.label",
        description: "tools.merger.description",
        icon: FileOutput,
      },
      {
        id: "porter",
        label: "tools.porter.label",
        description: "tools.porter.description",
        icon: GitBranch,
      },
      {
        id: "upscaler",
        label: "tools.upscaler.label",
        description: "tools.upscaler.description",
        icon: Maximize2,
      },
    ],
  },
  {
    id: "batch",
    title: "sections.batch.title",
    subtitle: "sections.batch.subtitle",
    icon: Shuffle,
    accent: "amber",
    tools: [
      {
        id: "randomizer",
        label: "tools.randomizer.label",
        description: "tools.randomizer.description",
        icon: Shuffle,
      },
      {
        id: "massFx",
        label: "tools.massFx.label",
        description: "tools.massFx.description",
        icon: Layers2,
      },
      {
        id: "audio",
        label: "tools.audio.label",
        description: "tools.audio.description",
        icon: AudioLines,
      },
      {
        id: "convertToNewVersion",
        label: "tools.convertToNewVersion.label",
        shortLabel: "tools.convertToNewVersion.shortLabel",
        description: "tools.convertToNewVersion.description",
        icon: RefreshCw,
      },
      {
        id: "showcase",
        label: "tools.showcase.label",
        description: "tools.showcase.description",
        icon: GalleryVerticalEnd,
      },
      {
        id: "texturePackInstaller",
        label: "tools.texturePackInstaller.label",
        shortLabel: "tools.texturePackInstaller.shortLabel",
        dockLabel: "tools.texturePackInstaller.shortLabel",
        description: "tools.texturePackInstaller.description",
        icon: PackageOpen,
      },
    ],
  },
];

export const TOOL_COUNT = TOOL_NAV_SECTIONS.reduce(
  (count, section) => count + section.tools.filter((tool) => !tool.upcoming).length,
  0,
);

export const UPCOMING_TOOL_COUNT = TOOL_NAV_SECTIONS.reduce(
  (count, section) => count + section.tools.filter((tool) => tool.upcoming).length,
  0,
);

export function getToolSection(toolId: AppToolId): ToolNavSection | undefined {
  return TOOL_NAV_SECTIONS.find((section) =>
    section.tools.some((entry) => entry.id === toolId),
  );
}

export function getToolAccent(toolId: AppToolId): ToolAccent {
  return getToolSection(toolId)?.accent ?? "sky";
}

export function getToolMeta(toolId: AppToolId): ToolNavEntry | undefined {
  for (const section of TOOL_NAV_SECTIONS) {
    const tool = section.tools.find((entry) => entry.id === toolId);
    if (tool) {
      return tool;
    }
  }
  return undefined;
}

export function isUpcomingTool(toolId: AppToolId): boolean {
  return getToolMeta(toolId)?.upcoming === true;
}

// ADR-001: desktop-only Upscaler and Convert. See docs/adrs/001-desktop-only-tools.md
// ADR-004: Menu Maker's engine is built for desktop only. See docs/adrs/004-menu-maker-desktop-only-engine.md
/**
 * Tools omitted from the mobile shell.
 * - `upscaler`: desktop Vulkan sidecars
 * - `convertToNewVersion`: needs Geometry Dash `Resources` (not accessible on Android)
 * - `menuMaker`: its engine (SVG and text drawing, system fonts) is not compiled for Android
 * - `fontMaker`: it draws with the fonts installed on a computer, through that same engine
 * - `showcase`: it sets the words of its pictures with that engine too
 */
const DESKTOP_ONLY_TOOLS: ReadonlySet<AppToolId> = new Set([
  "upscaler",
  "convertToNewVersion",
  "menuMaker",
  "fontMaker",
  "showcase",
]);

export function isDesktopOnlyTool(toolId: AppToolId): boolean {
  return DESKTOP_ONLY_TOOLS.has(toolId);
}

export function isToolUnavailableOnMobile(toolId: AppToolId): boolean {
  return isUpcomingTool(toolId) || isDesktopOnlyTool(toolId);
}

/** Tools listed in home / dock / grid on Android (desktop-only tools are omitted). */
export function isToolListedOnMobile(toolId: AppToolId): boolean {
  return !isDesktopOnlyTool(toolId);
}

export const MOBILE_TOOL_COUNT = TOOL_NAV_SECTIONS.reduce(
  (count, section) =>
    count +
    section.tools.filter(
      (tool) => !tool.upcoming && isToolListedOnMobile(tool.id),
    ).length,
  0,
);
