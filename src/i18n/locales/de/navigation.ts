const navigation = {
  title: "Navigation",
  showPanel: "Navigation anzeigen",
  hidePanel: "Navigation ausblenden",
  home: "Start",
  settings: "Einstellungen",
  copyrightAria: "Copyright und Info",
  copyrightTitle: "© {{holder}} {{year}}",
  comingSoonTitle: "{{tool}} — demnächst",
  homeScreen: {
    eyebrow: "Textur-Werkzeuge",
    title: "Woran möchtest du arbeiten?",
    splash: {
      general: [
        "Woran möchtest du arbeiten?",
        "Wähl ein Werkzeug und leg los.",
        "Sheets, Icons, Glow — was kommt als Nächstes?",
        "Wieder ein Pack, wieder ein Tag.",
        "Lass uns etwas Schönes machen.",
      ],
      morning: ["Guten Morgen. Was zuerst?", "Frischer Start — welches Werkzeug?"],
      afternoon: ["Nachmittagssession. Was bauen wir?"],
      evening: ["Abend im Studio. Was steht an?", "Noch ein Sheet, bevor Schluss ist?"],
      night: ["Späte Texture-Runde?", "Die Icons können warten … oder auch nicht."],
      monday: ["Montag. Fang ruhig mit einer kleinen Änderung an."],
      friday: ["Freitag. Noch ein Pack vor dem Wochenende?"],
      weekend: ["Wochenendprojekt.", "Keine Eile — such dir was Schönes aus."],
    },
    pathLead: "Fahre mit der Maus über ein Werkzeug für eine Vorschau. Klicke einmal, um es zu öffnen.",
    wordmarkCopyright: "{{year}} {{holder}}",
    sectionIndex: "{{index}} · {{count}}",
    toolsReady: "Werkzeuge bereit",
    toolsAvailableAria: "{{count}} Werkzeuge verfügbar",
    comingSoonCount: "+{{count}} demnächst",
    cardComingSoon: "Demnächst",
    aboutTitle: "Info",
    aboutSubtitle: "Copyright, Lizenz und Links",
    aboutCardLabel: "Copyright & Info",
    openPacksFolder: "Pack-Ordner öffnen",
    openGameFiles: "Spieldateien öffnen",
    openSaveFolder: "Speicherordner öffnen",
    utilitiesAria: "Schnellzugriff auf Ordner",
    openPacksFolderFailed: "Pack-Ordner konnte nicht geöffnet werden. Ist Geometry Dash installiert?",
    openGameFilesFailed: "Spieldateien-Ordner konnte nicht geöffnet werden. Ist Geometry Dash installiert?",
    openSaveFolderFailed: "Speicherordner konnte nicht geöffnet werden.",
  },
  sections: {
    design: {
      title: "Design & Effekte",
      subtitle: "Icons, Glow, Buttons und Partikel",
    },
    sheets: {
      title: "Gamesheets",
      subtitle: "Sheets teilen, kombinieren, skalieren und schärfen",
    },
    batch: {
      title: "Pack-Werkzeuge",
      subtitle: "Viele Dateien auf einmal ändern",
    },
  },
  tools: {
    iconEditor: {
      label: "Icon-Editor",
      description: "Teile, Farben und Position eines Icons bearbeiten.",
    },
    glowMaker: {
      label: "Glow-Maker",
      description: "Einen Glow um deine Icons legen.",
    },
    geodeButtons: {
      label: "Geode-Sprites",
      shortLabel: "Geode-Sprites",
      description: "Das Geode-Menüsprite-Gamesheet erstellen.",
    },
    menuRecolor: {
      label: "Menu Recolor",
      shortLabel: "Recolor",
      description: "Recolor menu sprites with hue bands.",
    },
    menuMaker: {
      label: "Menu Maker",
      shortLabel: "Menu Maker",
      description: "Menü-Buttons aus deinen Vorlagen und Symbolen erstellen.",
    },
    fontMaker: {
      label: "Font Maker",
      shortLabel: "Font Maker",
      description: "Geometry-Dash-Schriftdateien aus jeder Schrift auf deinem Computer erstellen.",
    },
    particleEditor: {
      label: "Partikel-Editor",
      shortLabel: "Partikel",
      description: "Partikeleffekte erstellen und anpassen.",
    },
    splitter: {
      label: "Splitter",
      description: "Ein Gamesheet in einzelne Sprites zerlegen.",
    },
    merger: {
      label: "Merger",
      description: "Sprites wieder zu einem Gamesheet zusammenfügen.",
    },
    porter: {
      label: "Porter",
      description: "HD-, UHD- oder Low-Quality-Versionen eines Sheets erstellen.",
    },
    upscaler: {
      label: "Upscaler",
      description: "Sprites schärfer und größer machen oder für die neueste Spielversion aktualisieren.",
    },
    randomizer: {
      label: "Randomizer",
      description: "Icons mischen. Den Code speichern, um dieselbe Mischung wiederzuverwenden.",
    },
    massFx: {
      label: "Mass FX",
      description: "Photoshop-artige Ebeneneffekte auf alle Icons eines Packs anwenden.",
    },
    audio: {
      label: "Audio",
      description: "Musik und Sounds des Spiels in einem Pack ersetzen.",
    },
    convertToNewVersion: {
      label: "Konverter",
      shortLabel: "Konverter",
      description: "Fehlende Sprites ergänzen, damit ein Pack im neuesten Spiel funktioniert.",
    },
    showcase: {
      label: "Showcase",
      description: "Ein sauberes Bild davon erstellen, was ein Pack ändert – fertig zum Veröffentlichen.",
    },
    texturePackInstaller: {
      label: "Texture-Pack-Installer",
      shortLabel: "Pack-Installer",
      description: "Texture Packs in Geometry Dash hinzufügen.",
    },
  },
  appPages: {
    kicker: "App",
    settingsDescription: "Darstellung, Sprache, Pfade und Updates.",
    aboutDescription: "Version, Copyright und Links.",
    onboardingTitle: "Willkommen",
    onboardingDescription: "Ersteinrichtung für Sprache, Stil und Geometry Dash.",
  },
  dock: {
    aria: "Werkzeuge",
    scrollPrevAria: "Werkzeuge nach links scrollen",
    scrollNextAria: "Werkzeuge nach rechts scrollen",
  },
  sidePanel: {
    resizeAria: "Seitenleiste in der Größe ändern",
    resizeValue: "{{px}} Pixel breit",
  },
  mobile: {
    cards: {
      design: {
        name: "Icons & Effekte",
        description: "Icons, Glows, Menü-Sprites und Partikel bearbeiten.",
      },
      sheets: {
        name: "Schneiden & zusammenfügen",
        description: "Ein Sheet zerlegen, Sprites zusammenführen oder ein Pack portieren.",
      },
      packs: {
        name: "Mischen & installieren",
        description: "Icons mischen oder ein Texturpaket installieren.",
      },
    },
    openPacks: "Packs öffnen",
    openGeodeFiles: "Geode-Dateien öffnen",
    storageAccess: "Speicherzugriff",
    openReportAria: "Bericht öffnen",
    closeSheetAria: "Schließen",
    sectionShortcutAria: "{{section}}, open first tool",
    backAria: "Back",
    showDrawerAria: "Show {{panel}}",
  },
} as const;

export default navigation;
