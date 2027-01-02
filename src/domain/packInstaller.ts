import type { ReportLevel } from "./operations";
import type { PackBackupTool } from "./settings";

export type PackMetadata = {
  textureldr: string;
  name: string;
  id: string;
  version: string;
  author: string;
};

export type InstallUnitKind = "pack" | "configTree" | "mod";

export type InstallTreeNode = {
  name: string;
  isDir: boolean;
  children?: InstallTreeNode[];
};

export type InstallUnit = {
  id: string;
  kind: InstallUnitKind;
  label: string;
  sourcePath: string;
  destinationPath: string;
  enabled: boolean;
  tree?: InstallTreeNode;
  metadata?: PackMetadata;
  packPngPath?: string;
  fileCount?: number;
};

export type InstallPlan = {
  sourcePath: string;
  workRoot: string;
  isZip: boolean;
  units: InstallUnit[];
  tempDir?: string;
};

export type CreateTexturePackRequest = {
  folderName: string;
  metadata: PackMetadata;
  packPngPath?: string;
  /** Optional folder whose contents are copied into the new pack. */
  sourceDir?: string;
};

export type CreateTexturePackResult = {
  packDir: string;
  packJsonPath: string;
  packPngPath?: string;
};

export type ReadPackMetadataResult = {
  metadata: PackMetadata | null;
  packPngPath: string | null;
};

export type PackInstallIssue = {
  level: ReportLevel;
  message: string;
  /** Stable id for localization. `packInstallReselectArchive` means the zip extract was already moved. */
  code?: string;
};

/** Matches `PACK_INSTALL_RESELECT_ARCHIVE_CODE` in the pack installer. */
export const PACK_INSTALL_RESELECT_ARCHIVE_CODE = "packInstallReselectArchive";

export type InstallPackResult = {
  installed: number;
  skipped: number;
  issues: PackInstallIssue[];
  /** Units whose zip extract was renamed into the destination. */
  consumedUnitIds?: string[];
};

export function packInstallIssueMessage(
  issue: PackInstallIssue,
  reselectArchive: string,
): string {
  if (issue.code === PACK_INSTALL_RESELECT_ARCHIVE_CODE) {
    return reselectArchive;
  }
  return issue.message;
}

function stripTrailingSeparators(value: string): string {
  return value.replace(/[\\/]+$/, "");
}

function slashPath(value: string): string {
  return stripTrailingSeparators(value.replace(/\\/g, "/"));
}

function pathHasPrefix(path: string, root: string): boolean {
  const pathNorm = slashPath(path);
  const rootNorm = slashPath(root);
  return pathNorm === rootNorm || pathNorm.startsWith(`${rootNorm}/`);
}

/**
 * After a zip install renames the extract, point a pack image that lived in the
 * source tree at the same file name in the installed folder.
 */
export function relocatedPackPngPath(
  unit: Pick<InstallUnit, "sourcePath" | "destinationPath" | "packPngPath">,
): string | undefined {
  const png = unit.packPngPath;
  if (
    !png ||
    slashPath(png) === slashPath(unit.sourcePath) ||
    !pathHasPrefix(png, unit.sourcePath)
  ) {
    return png;
  }
  const fileName = slashPath(png).split("/").pop();
  if (!fileName || fileName === "." || fileName === "..") {
    return png;
  }
  const dest = stripTrailingSeparators(unit.destinationPath);
  const sep = dest.includes("\\") && !dest.includes("/") ? "\\" : "/";
  return `${dest}${sep}${fileName}`;
}

export type InstallPackOptions = {
  convertToLatestVersion: boolean;
  gameVersion: string;
  /** Run Porter on each pack and overlay outputs into the installed pack folder. */
  portPacks: boolean;
  /** Porter "Port to Low Graphics". */
  lowPort: boolean;
  sheetConcurrency?: number;
};

export const DEFAULT_INSTALL_PACK_OPTIONS: InstallPackOptions = {
  convertToLatestVersion: false,
  gameVersion: "",
  portPacks: false,
  lowPort: false,
  sheetConcurrency: 5,
};

export type PackInstallProgress = {
  unitId: string;
  label: string;
  completed: number;
  total: number;
};

/** The backup that "Restore previous version" brings back. */
export type PreviousPackVersion = {
  /** Milliseconds since 1970. */
  createdMs: number;
  /** What changed the pack after the backup. */
  operation: PackBackupTool;
};

export type InstalledPack = {
  id: string;
  folderName: string;
  path: string;
  metadata?: PackMetadata;
  packPngPath?: string;
  fileCount?: number;
  previousVersion?: PreviousPackVersion;
};

export type PackOperationKind =
  | "convertToNewVersion"
  | "porterSplitter"
  | "splitter";

export type RunPackOperationOptions = {
  gameVersion?: string;
  lowPort?: boolean;
  /** Splitter output folder (`Split/` is written underneath). */
  outputDir?: string;
  sheetConcurrency?: number;
};

export type RunPackOperationResult = {
  message: string;
  issues: PackInstallIssue[];
};

export type UpdateInstalledPackMetadataRequest = {
  packDir: string;
  metadata: PackMetadata;
  /** When true, apply `packPngPath` (string = copy, null/undefined = clear). */
  updatePackPng: boolean;
  packPngPath?: string | null;
};

export type PackInstallerMode = "install" | "create" | "library";

export type PackInstallerLibraryRailTab = "metadata" | "applied";

export type AppliedPackEntry = {
  folderName: string;
  path: string;
  displayName: string;
  packPngPath?: string;
  missing?: boolean;
};

export type ReadTextureLoaderAppliedResult = {
  savedJsonPath: string;
  modSaveDir: string;
  supported: boolean;
  entries: AppliedPackEntry[];
};

/** Shared UI bridge between the tool panel and the metadata rail. */
export type PackInstallerBridge = {
  mode: PackInstallerMode;
  selectedUnit: InstallUnit | null;
  /** Library-mode selection (kept separate from install plan units). */
  libraryPack: InstalledPack | null;
  packPngDataUrl: string | null;
  createMetadata: PackMetadata;
  createPackPngPath: string | null;
  /** Optional source folder to copy into the new pack on create. */
  createSourceDir: string | null;
  /** Pending library PNG path override before Save (null = clear, undefined = unchanged). */
  libraryPackPngPath: string | null | undefined;
  libraryPackPngDirty: boolean;
  librarySaving: boolean;
  libraryRailTab: PackInstallerLibraryRailTab;
  appliedEntries: AppliedPackEntry[];
  appliedDirty: boolean;
  appliedSaving: boolean;
  appliedConfigPath: string | null;
  appliedSupported: boolean;
};

export const DEFAULT_PACK_METADATA: PackMetadata = {
  textureldr: "1.5.0",
  name: "",
  id: "",
  version: "1.0.0",
  author: "",
};

export const DEFAULT_PACK_INSTALLER_BRIDGE: PackInstallerBridge = {
  mode: "install",
  selectedUnit: null,
  libraryPack: null,
  packPngDataUrl: null,
  createMetadata: DEFAULT_PACK_METADATA,
  createPackPngPath: null,
  createSourceDir: null,
  libraryPackPngPath: undefined,
  libraryPackPngDirty: false,
  librarySaving: false,
  libraryRailTab: "applied",
  appliedEntries: [],
  appliedDirty: false,
  appliedSaving: false,
  appliedConfigPath: null,
  appliedSupported: true,
};

/** Name of a pack in the library: from `pack.json`, or else its folder. */
export function installedPackTitle(pack: InstalledPack): string {
  return pack.metadata?.name?.trim() || pack.folderName;
}

/** Packs whose name, author or folder contains the search text, in the same order. */
export function filterInstalledPacks(packs: InstalledPack[], search: string): InstalledPack[] {
  // Folder names from macOS can spell accents as separate characters.
  const searchable = (text: string): string => text.normalize("NFC").toLowerCase();
  const query = searchable(search.trim());
  if (!query) {
    return packs;
  }
  return packs.filter((pack) =>
    [installedPackTitle(pack), pack.metadata?.author ?? "", pack.folderName].some((text) =>
      searchable(text).includes(query),
    ),
  );
}

export function slugifyPackIdSegment(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function folderNameFromPackName(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) {
    return "";
  }
  return trimmed.replace(/[<>:"/\\|?*]+/g, "").trim();
}
