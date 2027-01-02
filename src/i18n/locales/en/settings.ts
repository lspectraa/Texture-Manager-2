const settings = {
  title: "Settings",
  description: "Change how the app looks, find Geometry Dash, and set tool defaults.",
  statusAria: "Settings status",
  themeChip: "{{theme}} theme",
  concurrentChip: "{{count}} concurrent",
  gdChip: "GD {{status}}",
  appearance: {
    title: "Appearance",
    subtitle: "Choose a look",
  },
  theme: "Theme",
  /** Home shortcut to the About page. Android still shows it in Settings. */
  aboutLink: "About Texture Manager 2",
  language: {
    title: "Language",
    subtitle: "Language used in the app",
    label: "Language",
    aria: "Language",
  },
  background: {
    label: "App background",
    aria: "App background",
    random: "Random",
    defaultMeta: "Default",
    opacity: "Background opacity",
    noneFound: "No game backgrounds found yet. Set your Geometry Dash folder to load them.",
    custom: {
      label: "Custom backgrounds",
      aria: "Custom app backgrounds",
      add: "Add image",
      addTitle: "Choose a background image",
      imageFilter: "Images",
      empty: "Add your own images. They’re saved here as grayscale.",
      removeAria: "Remove {{name}}",
    },
  },
  performance: {
    title: "Performance",
    subtitle: "How many sheets tools work on at once",
    concurrentGamesheets: "Sheets at once",
    rangeHint: "1–64",
  },
  cache: {
    title: "Cache & data",
    subtitle: "Where cached game files are stored",
    gameFilesRoot: "Game files folder",
    splitCache: "Split cache",
    openCacheFolder: "Open cache folder",
    regenerateSpriteIndex: "Regenerate sprite index",
    regenerateSpriteIndexHint:
      "Rebuilds the lookup list for sheets you’ve already indexed. It does not scan the whole game folder.",
    resetDefaults: "Reset defaults",
  },
  packBackups: {
    title: "Pack backups",
    subtitle: "Protect packs in your library",
    beforeChanges: "Back up before a tool changes a pack",
    beforeChangesHint:
      "Saves a copy of the pack first. “Restore previous version” in the library brings it back. The last 3 copies of each pack are kept. On by default.",
    toolsHint:
      "“Default” follows the setting above, also when you change it later. “On” and “Off” apply to that tool only.",
    followsSettingsHint: "“Default” follows the Pack backups setting in Settings.",
    beforeTool: "Back up before running {{tool}}",
    tools: {
      convertToNewVersion: "Back up before Convert",
      porterSplitter: "Back up before Port",
    },
    toolPage: {
      label: "Back up the pack first",
      on:
        "The output folder is in the library pack “{{name}}”. A copy of the pack is saved before the tool runs. “Restore previous version” in the library brings it back.",
      off:
        "The output folder is in the library pack “{{name}}”. No copy is saved, so what the tool changes can’t be undone.",
      notNeeded:
        "The output folder is in the library pack “{{name}}”. This tool writes to a new folder and leaves the pack’s own files as they are, so no backup is made.",
    },
    modes: {
      defaultOn: "Default (on)",
      defaultOff: "Default (off)",
      on: "On",
      off: "Off",
    },
  },
  geometryDash: {
    title: "Geometry Dash",
    subtitle: "The Geometry Dash folder used for game files and Geode",
    subtitleMobile: "Geode media folder used for packs and Geode Sprites",
    notFound: "Not found",
    manualOverride: "Manual override",
    autoDetected: "Auto-detected",
    overrideActive: "Override active",
    detectedPathAvailable: "Detected path available",
    noAutoDetect: "No auto-detect result",
    installLocation: "Install location",
    browseHint:
      "Browse to your Geometry Dash folder, or install via Steam and re-detect.",
    androidHint:
      "Geode lives on internal storage at Android/media/com.geode.launcher/game/geode. Grant all-files access under Special app access, then Re-detect.",
    grantAllFilesAccess: "Grant all-files access",
    applyPath: "Apply path",
    clearOverride: "Clear override",
    redetect: "Re-detect",
  },
  updates: {
    title: "Updates",
    subtitle: "See if a newer version is available",
    checkForUpdates: "Check for updates",
    checking: "Checking…",
    upToDate: "You are on the latest version (v{{version}}).",
    available: "Version {{version}} is available (you have v{{current}}).",
    unsupported: "Update checks require the installed app.",
    checkFailed: "Could not check for updates. {{error}}",
    installBlocked: "Finish the current operation before installing an update.",
    androidUnavailable: "Updates are installed from the store or a new APK on Android.",
    androidInstallHint:
      "Android will ask permission to install updates from this app if not already allowed.",
    installPermissionRequired:
      "Allow installs from Texture Manager 2 in system settings, then try again.",
    integrityFailed: "The downloaded update failed integrity verification.",
    installing: "Downloading and installing…",
    downloading: "Downloading update… {{percent}}%",
    installAndRestart: "Install and restart",
    installApk: "Download and install",
    availableTitle: "Update available",
    availableMeta: "Install and restart to apply this version.",
    availableMetaAndroid:
      "Download the APK, then confirm the system install prompt.",
    waitForOperation: "Finish the current operation before installing.",
    later: "Later",
    dismiss: "Dismiss update",
  },
  saveFailed: "Could not save language preference. {{error}}",
} as const;

export default settings;
