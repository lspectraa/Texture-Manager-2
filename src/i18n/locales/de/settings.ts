const settings = {
  title: "Einstellungen",
  description: "Ändere das Aussehen der App, finde Geometry Dash und lege Werkzeug-Standards fest.",
  statusAria: "Einstellungsstatus",
  themeChip: "Theme {{theme}}",
  concurrentChip: "{{count}} parallel",
  gdChip: "GD {{status}}",
  appearance: {
    title: "Darstellung",
    subtitle: "Wähle einen Look",
  },
  theme: "Theme",
  /** Home shortcut to the About page. Android still shows it in Settings. */
  aboutLink: "Über Texture Manager 2",
  language: {
    title: "Sprache",
    subtitle: "Sprache der App",
    label: "Sprache",
    aria: "Sprache",
  },
  background: {
    label: "App-Hintergrund",
    aria: "App-Hintergrund",
    random: "Zufällig",
    defaultMeta: "Standard",
    opacity: "Hintergrund-Deckkraft",
    noneFound: "Noch keine Spielhintergründe gefunden. Lege deinen Geometry-Dash-Ordner fest, um sie zu laden.",
    custom: {
      label: "Eigene Hintergründe",
      aria: "Eigene App-Hintergründe",
      add: "Bild hinzufügen",
      addTitle: "Hintergrundbild auswählen",
      imageFilter: "Bilder",
      empty: "Füge eigene Bilder hinzu. Sie werden hier in Graustufen gespeichert.",
      removeAria: "{{name}} entfernen",
    },
  },
  performance: {
    title: "Leistung",
    subtitle: "Wie viele Sheets die Werkzeuge gleichzeitig bearbeiten",
    concurrentGamesheets: "Sheets gleichzeitig",
    rangeHint: "1–64",
  },
  cache: {
    title: "Cache & Daten",
    subtitle: "Wo zwischengespeicherte Spieldateien liegen",
    gameFilesRoot: "Spieldateien-Ordner",
    splitCache: "Split-Cache",
    openCacheFolder: "Cache-Ordner öffnen",
    regenerateSpriteIndex: "Sprite-Index neu erzeugen",
    regenerateSpriteIndexHint:
      "Erneuert die Liste der bereits erfassten Sheets. Der ganze Spielordner wird nicht durchsucht.",
    resetDefaults: "Standardwerte zurücksetzen",
  },
  packBackups: {
    title: "Pack-Backups",
    subtitle: "Schützt Packs in deiner Bibliothek",
    beforeChanges: "Sichern, bevor ein Werkzeug ein Pack ändert",
    beforeChangesHint:
      "Speichert zuerst eine Kopie des Packs. „Vorherige Version wiederherstellen“ in der Bibliothek holt sie zurück. Pro Pack bleiben die letzten 3 Kopien erhalten. Standardmäßig an.",
    toolsHint:
      "„Standard“ folgt der Einstellung oben, auch wenn du sie später änderst. „An“ und „Aus“ gelten nur für dieses Werkzeug.",
    followsSettingsHint: "„Standard“ folgt der Einstellung für Pack-Backups in den Einstellungen.",
    beforeTool: "Vor dem Ausführen von {{tool}} sichern",
    tools: {
      convertToNewVersion: "Vor dem Konvertieren sichern",
      porterSplitter: "Vor dem Portieren sichern",
    },
    toolPage: {
      label: "Pack zuerst sichern",
      on:
        "Der Ausgabeordner liegt im Bibliotheks-Pack „{{name}}“. Vor dem Ausführen wird eine Kopie des Packs gespeichert. „Vorherige Version wiederherstellen“ in der Bibliothek holt sie zurück.",
      off:
        "Der Ausgabeordner liegt im Bibliotheks-Pack „{{name}}“. Es wird keine Kopie gespeichert, die Änderungen lassen sich also nicht rückgängig machen.",
      notNeeded:
        "Der Ausgabeordner liegt im Bibliotheks-Pack „{{name}}“. Dieses Werkzeug schreibt in einen neuen Ordner und lässt die Dateien des Packs, wie sie sind. Deshalb gibt es keine Sicherung.",
    },
    modes: {
      defaultOn: "Standard (an)",
      defaultOff: "Standard (aus)",
      on: "An",
      off: "Aus",
    },
  },
  geometryDash: {
    title: "Geometry Dash",
    subtitle: "Der Geometry-Dash-Ordner für Spieldateien und Geode",
    subtitleMobile: "Geode-Media-Ordner für Packs und Geode-Sprites",
    notFound: "Nicht gefunden",
    manualOverride: "Manuelle Überschreibung",
    autoDetected: "Automatisch erkannt",
    overrideActive: "Überschreibung aktiv",
    detectedPathAvailable: "Erkannter Pfad verfügbar",
    noAutoDetect: "Kein Ergebnis der automatischen Erkennung",
    installLocation: "Installationsort",
    browseHint:
      "Wähle deinen Geometry-Dash-Ordner oder installiere über Steam und erkenne erneut.",
    androidHint:
      "Looks for Geode at Android/media/com.geode.launcher/game/geode. Grant all-files access if detection fails, then tap Re-detect.",
    grantAllFilesAccess: "Grant all-files access",
    applyPath: "Pfad übernehmen",
    clearOverride: "Überschreibung löschen",
    redetect: "Erneut erkennen",
  },
  updates: {
    title: "Updates",
    subtitle: "Prüfen, ob eine neuere Version verfügbar ist",
    checkForUpdates: "Nach Updates suchen",
    checking: "Wird geprüft…",
    upToDate: "Du nutzt die neueste Version (v{{version}}).",
    available: "Version {{version}} ist verfügbar (du hast v{{current}}).",
    unsupported: "Update-Prüfungen erfordern die installierte Desktop-App.",
    checkFailed: "Update-Prüfung fehlgeschlagen. {{error}}",
    installBlocked: "Beende den aktuellen Vorgang, bevor du ein Update installierst.",
    androidUnavailable: "Updates are installed from the store or a new APK on Android.",
    androidInstallHint:
      "Android will ask permission to install updates from this app if not already allowed.",
    installPermissionRequired:
      "Allow installs from Texture Manager 2 in system settings, then try again.",
    integrityFailed: "The downloaded update failed integrity verification.",
    installing: "Wird heruntergeladen und installiert…",
    downloading: "Update wird heruntergeladen… {{percent}} %",
    installAndRestart: "Installieren und neu starten",
    installApk: "Download and install",
    availableTitle: "Update verfügbar",
    availableMeta: "Installieren und neu starten, um von v{{current}} auf v{{version}} zu wechseln.",
    availableMetaAndroid:
      "Download the APK, then confirm the system install prompt.",
    waitForOperation: "Beende den aktuellen Vorgang vor der Installation.",
    later: "Später",
    dismiss: "Update ausblenden",
  },
  saveFailed: "Spracheinstellung konnte nicht gespeichert werden. {{error}}",
} as const;

export default settings;
