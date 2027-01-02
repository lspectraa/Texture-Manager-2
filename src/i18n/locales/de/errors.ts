const errors = {
  defaults: {
    loadFailed: "Phasen-Standardwerte konnten nicht vom Backend geladen werden.",
    unexpectedLoadFailure: "Unerwarteter Fehler beim Laden der Standardwerte.",
  },
  runtime: {
    folderPickerUnavailable: "Die Ordnerauswahl ist in der Tauri-Laufzeit verfügbar.",
    filePickerUnavailable: "Die Dateiauswahl ist nur in der Tauri-Laufzeit verfügbar.",
    importFailed: "Could not import the selected files into the app.",
    upscalerAndroidUnavailable: "Upscaler is not available on Android.",
    geodeSpritesRuntimeRequired:
      "„Geode-Sprites“ ist nur in der Tauri-Laufzeit verfügbar.",
  },
  validation: {
    splitterPathsRequired: "Splitter benötigt ein Eingabe- und ein Ausgabeverzeichnis.",
    porterPathsRequired: "Porter benötigt ein Eingabe- und ein Ausgabeverzeichnis.",
    upscalerPathsRequired: "Upscaler requires both input and output directories.",
    upscalerVersionRequired:
      "Upscaler convert-to-latest requires a previous game version.",
    mergerPathsRequired: "Merger benötigt ein Eingabe- und ein Ausgabeverzeichnis.",
    glowMakerPathsRequired: "Glow-Maker benötigt ein Eingabe- und ein Ausgabeverzeichnis.",
    convertPathsRequired:
      "Konverter benötigt ein Eingabe- und ein Ausgabeverzeichnis.",
    convertVersionRequired: "Konverter benötigt eine frühere Spielversion.",
    randomizerPathsRequired: "Randomizer benötigt ein Eingabe- und ein Ausgabeverzeichnis.",
    massFxPathsRequired: "Mass FX benötigt ein Eingabe- und ein Ausgabeverzeichnis.",
    massFxNoEffect:
      "Schalte mindestens einen Effekt ein oder ändere die Fülloptionen, bevor du Mass FX ausführst.",
    massFxNoSpriteType: "Schalte mindestens eine Sprite-Art ein, bevor du Mass FX ausführst.",
    geodeButtonsPathsRequired:
      "„Geode-Sprites“ benötigt ein Eingabe- und ein Ausgabeverzeichnis.",
    menuRecolorPathsRequired: "Menu Recolor requires both input and output directories.",
    operationRequestMissing: "Es wurde keine Vorgangsanfrage erstellt.",
  },
  operation: {
    cancelled: "Vorgang abgebrochen.",
    backendExecutionFailed: "Vorgang konnte nicht über das Backend ausgeführt werden. {{error}}",
  },
  geodeButtons: {
    gameFilesNotFound:
      "geode.loader-Spieldateien konnten nicht aufgelöst werden. Setze TM_GEOMETRY_DASH_DIR oder installiere Geometry Dash + Geode über Steam.",
    gameFilesNotFoundMobile:
      "Could not resolve geode.loader under Android/media/com.geode.launcher/game/geode. Grant all-files access, then Re-detect.",
    resolveDefaultInputFailed: "Standardeingabe konnte nicht aufgelöst werden.",
    blankSheetNotFound:
      "BlankSheet konnte in geode.loader (oder im gewählten Eingabeverzeichnis) nicht automatisch gefunden werden.",
    autoSelectPlistFailed: "Plist konnte nicht automatisch ausgewählt werden.",
    readTargetFramesFailed: "Ziel-Frames konnten nicht gelesen werden.",
    imageLoadFailed: "Bild konnte nicht geladen werden",
  },
  packInstaller: {
    geometryDashRequired:
      "Geometry-Dash-Pfad nicht gefunden. Lege ihn in den Einstellungen fest (oder installiere GD + Geode über Steam), bevor du Packs installierst.",
    geodeRequiredMobile:
      "Geode folder not found. Install Geometry Dash with Geode Launcher, grant all-files access if needed, then Re-detect in Settings.",
    geodeCheckingAccess: "Checking storage access…",
    geodeInternalStorageHint:
      "Looking on internal storage at {{path}}. All-files access is under Android Settings → Special app access (not the normal App permissions list).",
    allFilesAccessRequired:
      "Android blocked access to Geode files. Tap Grant all-files access, allow Texture Manager 2, then Re-detect.",
    grantAllFilesAccess: "Grant all-files access",
    allFilesAccessRequestFailed: "Could not open the Android all-files access settings page.",
    runtimeUnavailable: "Pack Installer is available only in the desktop app.",
    discoverFailed: "Failed to discover install units from the selected source.",
    installFailed: "Failed to install the selected pack units.",
    createFailed: "Failed to create the texture pack folder.",
    openFolderFailed: "Failed to open the pack folder.",
    noUnitsSelected: "Select at least one install unit.",
    convertVersionRequired: "Choose the pack's previous game version when Convert to Latest Version is enabled.",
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
    browseSpritesFailed: "Die Sprites in diesem Pack konnten nicht gelesen werden.",
    openInFailed: "„{{file}}“ konnte nicht in „{{app}}“ geöffnet werden.",
    openInChooseFailed: "Diese App kann nicht verwendet werden.",
    saveSpriteFailed: "Das Sprite konnte nicht gespeichert werden.",
    exportZipFailed: "Das Pack konnte nicht exportiert werden.",
    duplicateFailed: "Das Pack konnte nicht dupliziert werden.",
    restoreFailed: "Die vorherige Version konnte nicht wiederhergestellt werden.",
    splitOutputRequired: "Choose an output folder before splitting the pack.",
    metadataInvalid: "pack.json is missing required fields (textureldr, name, id, version, author).",
    metadataNoPackJson: "This pack has no pack.json file.",
    reselectArchive:
      "Die entpackten Dateien wurden bereits verschoben. Wähle das Archiv erneut aus, um die Installation zu wiederholen.",
  },
  iconEditor: {
    decodeFrameFailed: "Das extrahierte Frame-Bild konnte nicht dekodiert werden.",
    allocateCanvasFailed: "Canvas für das extrahierte Frame konnte nicht angelegt werden.",
    loadSheetFailed: "Icon-Sheet konnte nicht geladen werden.",
    runtimeUnavailable: "Der Icon-Editor ist nur in der Tauri-Laufzeit verfügbar.",
    savePlistFailed: "Plist-Änderungen konnten nicht gespeichert werden.",
    renameSheetFailed: "Sheet-Dateien konnten nicht umbenannt werden.",
    swapNamesFailed: "Sheet-Namen konnten nicht getauscht werden.",
    saveCopyFailed: "Sheet-Kopie konnte nicht gespeichert werden.",
    textureImportUnavailable: "Der Texturimport ist nur in der Tauri-Laufzeit verfügbar.",
    inferStemFailed:
      "Der Icon-Stamm konnte nicht aus dem Plist abgeleitet werden. Erwartet werden Frame-Namen wie {type}_{number}_001, {type}_{number}_2_001, {type}_{number}_3_001, {type}_{number}_glow_001 oder {type}_{number}_extra_001.",
    robotExtraUnsupported: "Extra wird nur am Roboterkopf unterstützt.",
    spiderExtraUnsupported: "Extra wird nur am Spinnenkörper (Teil 01) unterstützt.",
    importTextureFailed: "Textur konnte nicht importiert werden.",
    noVisibleLayers: "Keine sichtbaren Icon-Ebenen zum Exportieren vorhanden.",
    noVisibleLayersDetail:
      "Weise vor dem Herunterladen mindestens ein Frame zu (zum Beispiel „Primär“).",
    stageUnavailable: "Auf die Icon-Bühne konnte für den Export nicht zugegriffen werden.",
    stageUnavailableDetail:
      "Die Referenz auf das Bühnenelement war beim Vorbereiten des Downloads null.",
    noRenderedLayers: "Keine gerenderten Icon-Ebenen zum Exportieren vorhanden.",
    noRenderedLayersDetail:
      "Die DOM-Begrenzungen der Ebenen waren beim Vorbereiten des Icon-PNGs leer.",
    exportPngFailed: "Icon-PNG konnte nicht exportiert werden.",
    cause: "Ursache: {{cause}}",
  },
} as const;

export default errors;
