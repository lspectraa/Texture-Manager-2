import type { AppLocaleResources } from "../../types";

/** The Showcase part of the `tools` texts. The engine writes some of them on the picture. */
const showcase: AppLocaleResources["tools"]["showcase"] = {
  pack: {
    title: "Pack",
    library: "De la bibliothèque",
    choose: "Choisissez un pack…",
    folder: "Dossier du pack",
    reading: "Lecture du pack…",
    planning: "Examen du pack : {{done}} sur {{total}}",
    progress: "Lecture du pack : {{done}} sur {{total}}",
    stop: "Arrêter",
    again: "Relire",
    compared: "Tout ce qui est affiché diffère de votre Geometry Dash.",
    unchanged_one:
      "{{count}} élément est identique à celui de votre Geometry Dash et n’est pas affiché.",
    unchanged_other:
      "{{count}} éléments sont identiques à ceux de votre Geometry Dash et ne sont pas affichés.",
    notCompared:
      "Geometry Dash est introuvable : le pack n’a pas pu être comparé. Ce que le pack ne change pas est donc affiché aussi.",
    openSettings: "Ouvrir les paramètres",
    unreadable_one: "{{count}} fichier n’a pas pu être lu",
    unreadable_other: "{{count}} fichiers n’ont pas pu être lus",
  },
  layout: {
    title: "Mise en page",
    presets: {
      fullSheet: "Planche complète",
      thumbnail: "Miniature",
      square: "Carré",
      tall: "Vertical",
    },
    hints: {
      fullSheet: "1920 pixels de large et aussi haute que nécessaire.",
      thumbnail: "1280 × 720, pour YouTube.",
      square: "1080 × 1080, pour les réseaux sociaux.",
      tall: "1080 × 1920, pour les téléphones et les stories.",
    },
  },
  contents: {
    title: "Contenu",
    count: "{{name}} ({{count}})",
  },
  sections: {
    icons: "Icônes",
    buttons: "Boutons",
    sprites: "Sprites du menu",
    fonts: "Polices",
    backgrounds: "Arrière-plans",
    grounds: "Sols",
  },
  iconTypes: {
    cube: "Cube",
    ship: "Vaisseau",
    ball: "Balle",
    ufo: "OVNI",
    wave: "Vague",
    robot: "Robot",
    spider: "Araignée",
    swing: "Swing",
    jetpack: "Jetpack",
  },
  text: {
    title: "Titre",
    name: "Nom du pack",
    byline: "Ligne de l’auteur",
    bylineOf: "par {{author}}",
    packImage: "Image du pack",
    noPackImage: "Ce pack n’a pas de pack.png.",
    watermark: "Filigrane",
    watermarkHint: "Une petite ligne : « {{text}} ».",
  },
  watermark: "Fait avec Texture Manager 2",
  background: {
    title: "Fond de l’image",
    style: "Style",
    kinds: {
      gradient: "Dégradé",
      solid: "Uni",
      pack: "Du pack",
    },
    color: "Couleur",
    top: "Première couleur",
    bottom: "Deuxième couleur",
    packHint: "Un arrière-plan du pack, flouté.",
    lacksPack: "Ce pack n’a pas d’arrière-plan à lui : le dégradé est utilisé.",
  },
  iconColors: {
    title: "Couleurs des icônes",
    primary: "Primaire",
    secondary: "Secondaire",
    glow: "Glow",
    glowHint: "Dans la couleur secondaire, comme dans le jeu.",
  },
  preview: {
    title: "Aperçu",
    view: "Taille de l’aperçu",
    whole: "Image entière",
    width: "Pleine largeur",
    alt: "Showcase de {{name}}",
    drawing: "Dessin de l’image…",
    choosePack: "Choisissez un pack pour créer une image de ce qu’il change.",
    notRead: "Le pack n’a pas pu être lu.",
    nothingChanged:
      "Ce pack n’a pas d’icônes, de sprites du menu, de polices, d’arrière-plans ni de sols différents de votre Geometry Dash.",
    nothingFound:
      "Aucune icône, aucun sprite du menu, aucune police, aucun arrière-plan ni sol n’a été trouvé dans ce dossier.",
  },
  export: {
    format: "Format",
    size: "Taille en pixels",
    button: "Exporter…",
    saving: "Enregistrement…",
    dialogTitle: "Enregistrer le showcase",
    filters: {
      png: "Image PNG",
      jpg: "Image JPG",
    },
    saved: "Enregistré : {{file}} ({{width}} × {{height}}, {{megabytes}} Mo)",
    openFolder: "Ouvrir le dossier",
    openFailed: "Le dossier n’a pas pu être ouvert. {{reason}}",
    failed: "L’image n’a pas été enregistrée. {{reason}}",
    untouched: "Seule l’image est enregistrée. Les fichiers du pack restent tels quels.",
  },
  errors: {
    unknown: "Un problème est survenu.",
    packMissing: "Il n’y a pas de dossier à cet emplacement.",
    tooManyFiles:
      "Ce dossier contient trop de fichiers. Choisissez le dossier d’un seul pack de textures.",
    noPack: "Le pack n’est plus ouvert. Relisez-le.",
    sizeMissing: "Cette image est trop grande pour cette taille. Choisissez-en une plus petite.",
    insidePack: "Choisissez un emplacement en dehors du dossier du pack.",
    folderInTheWay: "Un dossier porte déjà ce nom.",
    saveFolderMissing: "Le dossier d’enregistrement n’existe pas.",
    cancelled: "La lecture a été arrêtée.",
    desktopOnly:
      "Showcase n’existe que dans l’application de bureau. Ouvrez Texture Manager 2 sur un ordinateur pour l’utiliser.",
  },
};

export default showcase;
