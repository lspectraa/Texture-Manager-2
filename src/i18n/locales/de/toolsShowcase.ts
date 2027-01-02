import type { AppLocaleResources } from "../../types";

/** The Showcase part of the `tools` texts. The engine writes some of them on the picture. */
const showcase: AppLocaleResources["tools"]["showcase"] = {
  pack: {
    title: "Pack",
    library: "Aus der Bibliothek",
    choose: "Pack auswählen…",
    folder: "Pack-Ordner",
    reading: "Das Pack wird gelesen…",
    progress: "Das Pack wird gelesen: {{done}} von {{total}}",
    stop: "Anhalten",
    again: "Noch einmal lesen",
    compared: "Alles Gezeigte sieht anders aus als in deinem Geometry Dash.",
    unchanged_one: "{{count}} Teil sieht aus wie in deinem Geometry Dash und fehlt deshalb.",
    unchanged_other: "{{count}} Teile sehen aus wie in deinem Geometry Dash und fehlen deshalb.",
    notCompared:
      "Geometry Dash wurde nicht gefunden, deshalb konnte das Pack nicht verglichen werden. Auch was das Pack nicht ändert, wird gezeigt.",
    openSettings: "Einstellungen öffnen",
    unreadable_one: "{{count}} Datei konnte nicht gelesen werden",
    unreadable_other: "{{count}} Dateien konnten nicht gelesen werden",
  },
  layout: {
    title: "Aufteilung",
    presets: {
      fullSheet: "Ganzer Bogen",
      thumbnail: "Vorschaubild",
      square: "Quadrat",
      tall: "Hochformat",
    },
    hints: {
      fullSheet: "1920 Pixel breit und so hoch, wie das Pack es braucht.",
      thumbnail: "1280 × 720, für YouTube.",
      square: "1080 × 1080, für soziale Netzwerke.",
      tall: "1080 × 1920, für Handys und Storys.",
    },
  },
  contents: {
    title: "Inhalt",
    count: "{{name}} ({{count}})",
  },
  sections: {
    icons: "Icons",
    buttons: "Buttons",
    sprites: "Menü-Sprites",
    fonts: "Schriften",
    backgrounds: "Hintergründe",
    grounds: "Böden",
  },
  iconTypes: {
    cube: "Würfel",
    ship: "Schiff",
    ball: "Ball",
    ufo: "UFO",
    wave: "Welle",
    robot: "Roboter",
    spider: "Spinne",
    swing: "Swing",
    jetpack: "Jetpack",
  },
  text: {
    title: "Titel",
    name: "Name des Packs",
    byline: "Autorenzeile",
    bylineOf: "von {{author}}",
    packImage: "Bild des Packs",
    noPackImage: "Dieses Pack hat kein pack.png.",
    watermark: "Wasserzeichen",
    watermarkHint: "Eine kleine Zeile: „{{text}}“.",
  },
  watermark: "Erstellt mit Texture Manager 2",
  background: {
    title: "Hintergrund des Bildes",
    style: "Stil",
    kinds: {
      gradient: "Verlauf",
      solid: "Einfarbig",
      pack: "Aus Pack",
    },
    color: "Farbe",
    top: "Erste Farbe",
    bottom: "Zweite Farbe",
    packHint: "Ein Hintergrund des Packs, weichgezeichnet.",
    lacksPack: "Dieses Pack hat keinen eigenen Hintergrund, deshalb wird der Verlauf benutzt.",
  },
  iconColors: {
    title: "Farben der Icons",
    primary: "Primär",
    secondary: "Sekundär",
    glow: "Glow",
    glowHint: "In der sekundären Farbe, wie im Spiel.",
  },
  preview: {
    title: "Vorschau",
    view: "Größe der Vorschau",
    whole: "Ganzes Bild",
    width: "Volle Breite",
    alt: "Showcase von {{name}}",
    drawing: "Das Bild wird gezeichnet…",
    choosePack: "Wähle ein Pack, um ein Bild davon zu machen, was es ändert.",
    notRead: "Das Pack konnte nicht gelesen werden.",
    nothingChanged:
      "Dieses Pack hat keine Icons, Menü-Sprites, Schriften, Hintergründe oder Böden, die anders aussehen als in deinem Geometry Dash.",
    nothingFound:
      "In diesem Ordner wurden keine Icons, Menü-Sprites, Schriften, Hintergründe oder Böden gefunden.",
  },
  export: {
    format: "Format",
    size: "Größe in Pixeln",
    button: "Exportieren…",
    saving: "Wird gespeichert…",
    dialogTitle: "Showcase speichern",
    filters: {
      png: "PNG-Bild",
      jpg: "JPG-Bild",
    },
    saved: "Gespeichert: {{file}} ({{width}} × {{height}}, {{megabytes}} MB)",
    openFolder: "Ordner öffnen",
    failed: "Das Bild wurde nicht gespeichert. {{reason}}",
    untouched: "Nur das Bild wird gespeichert. Die Dateien des Packs bleiben, wie sie sind.",
  },
  errors: {
    unknown: "Etwas ist schiefgelaufen.",
    packMissing: "An diesem Pfad gibt es keinen Ordner.",
    tooManyFiles:
      "Dieser Ordner hat zu viele Dateien. Wähle den Ordner eines einzelnen Texture Packs.",
    noPack: "Das Pack ist nicht mehr geöffnet. Lies es noch einmal.",
    sizeMissing: "Das Bild wird in dieser Größe zu groß. Wähle eine kleinere.",
    insidePack: "Wähle einen Ort außerhalb des Pack-Ordners.",
    folderInTheWay: "Ein Ordner hat schon diesen Namen.",
    saveFolderMissing: "Den Ordner zum Speichern gibt es nicht.",
    cancelled: "Das Lesen wurde angehalten.",
    desktopOnly:
      "Showcase gibt es nur in der Desktop-App. Öffne Texture Manager 2 an einem Computer, um es zu nutzen.",
  },
};

export default showcase;
