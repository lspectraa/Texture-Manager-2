const errors = {
  defaults: {
    loadFailed: "Failed to load phase defaults from backend.",
    unexpectedLoadFailure: "Unexpected error while loading defaults.",
  },
  runtime: {
    folderPickerUnavailable: "Folder picker is available in Tauri runtime.",
    filePickerUnavailable: "File picker is only available in Tauri runtime.",
    importFailed: "Could not import the selected files into the app.",
    upscalerAndroidUnavailable: "Upscaler is not available on Android.",
    geodeSpritesRuntimeRequired:
      "Geode Sprites is only available in Tauri runtime.",
  },
  validation: {
    splitterPathsRequired: "Splitter requires both input and output directories.",
    porterPathsRequired: "Porter requires both input and output directories.",
    upscalerPathsRequired: "Upscaler requires both input and output directories.",
    upscalerVersionRequired:
      "Upscaler convert-to-latest requires a previous game version.",
    mergerPathsRequired: "Merger requires both input and output directories.",
    glowMakerPathsRequired:
      "Glow Maker requires both input and output directories.",
    convertPathsRequired:
      "Converter requires both input and output directories.",
    convertVersionRequired:
      "Converter requires a previous game version.",
    randomizerPathsRequired:
      "Randomizer requires both input and output directories.",
    massFxPathsRequired: "Mass FX requires both input and output directories.",
    massFxNoEffect:
      "Switch on at least one effect, or change the blending options, before running Mass FX.",
    massFxNoSpriteType: "Switch on at least one sprite type before running Mass FX.",
    geodeButtonsPathsRequired:
      "Geode Sprites requires both input and output directories.",
    menuRecolorPathsRequired:
      "Menu Recolor requires both input and output directories.",
    operationRequestMissing: "No operation request was built.",
  },
  operation: {
    cancelled: "Operation cancelled.",
    backendExecutionFailed:
      "Failed to execute operation through backend. {{error}}",
  },
  geodeButtons: {
    gameFilesNotFound:
      "Could not resolve geode.loader game files. Set TM_GEOMETRY_DASH_DIR or install Geometry Dash + Geode via Steam.",
    gameFilesNotFoundMobile:
      "Could not resolve geode.loader under Android/media/com.geode.launcher/game/geode. Grant all-files access, then return to this screen.",
    resolveDefaultInputFailed: "Failed to resolve default input.",
    blankSheetNotFound:
      "Could not auto-find BlankSheet in geode.loader (or the selected input directory).",
    autoSelectPlistFailed: "Failed to auto-select plist.",
    readTargetFramesFailed: "Failed to read target frames.",
    imageLoadFailed: "failed to load image",
  },
  packInstaller: {
    geometryDashRequired:
      "Geometry Dash path not found. Set it in Settings (or install GD + Geode via Steam) before installing packs.",
    geodeRequiredMobile:
      "Geode folder not found on this phone’s internal storage. Install Geometry Dash with Geode Launcher, then return to this screen.",
    geodeCheckingAccess: "Checking storage access…",
    geodeInternalStorageHint:
      "Looking on internal storage at {{path}}. All-files access is under Android Settings → Special app access (not the normal App permissions list).",
    allFilesAccessRequired:
      "Android blocked reading internal storage. Tap Grant all-files access (Special app access), allow Texture Manager 2, then return here.",
    grantAllFilesAccess: "Grant all-files access",
    allFilesAccessRequestFailed: "Could not open the Android all-files access settings page.",
    runtimeUnavailable: "Pack Installer is available only in the desktop app.",
    discoverFailed: "Failed to discover install units from the selected source.",
    installFailed: "Failed to install the selected pack units.",
    createFailed: "Failed to create the texture pack folder.",
    openFolderFailed: "Failed to open the pack folder.",
    noUnitsSelected: "Select at least one install unit.",
    convertVersionRequired:
      "Choose the pack’s previous game version when Convert to Latest Version is enabled.",
    folderNameRequired: "Enter a folder name for the new pack.",
    invalidDropPng: "Drop a .png file for pack.png, or switch to Install mode for folders/zips.",
    invalidDropCreate:
      "Drop a pack folder or a .png for pack.png (use Install mode for zip archives).",
    listFailed: "Failed to list installed packs.",
    saveMetadataFailed: "Failed to save pack metadata.",
    appliedLoadFailed: "Failed to load applied pack order.",
    appliedSaveFailed: "Failed to save applied pack order.",
    operationFailed: "Failed to run the pack operation.",
    noLibraryPackSelected: "Select a pack from the library first.",
    openPacksFolderFailed: "Failed to open the packs folder.",
    deleteFailed: "Failed to delete the pack.",
    browseSpritesFailed: "Could not read the sprites in this pack.",
    openInFailed: "Could not open “{{file}}” in “{{app}}”.",
    openInChooseFailed: "This app can’t be used.",
    saveSpriteFailed: "Could not save the sprite.",
    exportZipFailed: "Could not export the pack.",
    duplicateFailed: "Could not duplicate the pack.",
    restoreFailed: "Could not restore the previous version.",
    splitOutputRequired: "Choose an output folder before splitting the pack.",
    metadataInvalid: "pack.json is missing required fields (textureldr, name, id, version, author).",
    metadataNoPackJson: "This pack has no pack.json file.",
    reselectArchive:
      "The extracted files were already moved. Select the archive again to retry this install.",
  },
  iconEditor: {
    decodeFrameFailed: "Failed to decode extracted frame image.",
    allocateCanvasFailed: "Failed to allocate canvas for extracted frame.",
    loadSheetFailed: "Failed to load icon sheet.",
    runtimeUnavailable: "Icon editor is available only in Tauri runtime.",
    savePlistFailed: "Failed to save plist changes.",
    renameSheetFailed: "Failed to rename sheet files.",
    swapNamesFailed: "Failed to swap sheet names.",
    saveCopyFailed: "Failed to save sheet copy.",
    textureImportUnavailable:
      "Texture import is available only in Tauri runtime.",
    inferStemFailed:
      "Could not infer icon stem from plist. Expected frame names like {type}_{number}_001, {type}_{number}_2_001, {type}_{number}_3_001, {type}_{number}_glow_001, or {type}_{number}_extra_001.",
    robotExtraUnsupported: "Extra is only supported on robot head.",
    spiderExtraUnsupported:
      "Extra is only supported on spider body (part 01).",
    importTextureFailed: "Failed to import texture.",
    noVisibleLayers: "No visible icon layers available to export.",
    noVisibleLayersDetail:
      "Assign at least one frame (for example, primary) before downloading.",
    stageUnavailable: "Failed to access icon stage for export.",
    stageUnavailableDetail:
      "Stage element ref was null while preparing download.",
    noRenderedLayers: "No rendered icon layers available to export.",
    noRenderedLayersDetail:
      "Layer DOM bounds were empty while preparing icon PNG.",
    exportPngFailed: "Failed to export icon PNG.",
    cause: "Cause: {{cause}}",
  },
} as const;

export default errors;
