const navigation = {
  title: "Navigation",
  showPanel: "Afficher la navigation",
  hidePanel: "Masquer la navigation",
  home: "Accueil",
  settings: "Paramètres",
  copyrightAria: "Droits d’auteur et à propos",
  copyrightTitle: "© {{holder}} {{year}}",
  comingSoonTitle: "{{tool}} — bientôt disponible",
  homeScreen: {
    eyebrow: "Outils de textures",
    title: "Sur quoi voulez-vous travailler ?",
    splash: {
      general: [
        "Sur quoi voulez-vous travailler ?",
        "Choisissez un outil et lancez-vous.",
        "Sheets, icônes, glow — et ensuite ?",
        "Encore un pack, encore une journée.",
        "Faisons quelque chose de joli.",
      ],
      morning: ["Bonjour. On commence par quoi ?", "Nouvelle session — quel outil ?"],
      afternoon: ["Session de l’après-midi. On fabrique quoi ?"],
      evening: ["Soirée studio. Qu’est-ce qu’il reste ?", "Encore une sheet avant d’arrêter ?"],
      night: ["Session textures de nuit ?", "Les icônes peuvent attendre… ou pas."],
      monday: ["Lundi. Commencez petit."],
      friday: ["Vendredi. Un pack avant le week-end ?"],
      weekend: ["Projet du week-end.", "Pas de rush — choisissez quelque chose d’amusant."],
    },
    pathLead: "Survolez un outil pour le prévisualiser. Cliquez une fois pour l’ouvrir.",
    wordmarkCopyright: "{{year}} {{holder}}",
    sectionIndex: "{{index}} · {{count}}",
    toolsReady: "outils prêts",
    toolsAvailableAria: "{{count}} outils disponibles",
    comingSoonCount: "+{{count}} bientôt",
    cardComingSoon: "Bientôt disponible",
    aboutTitle: "À propos",
    aboutSubtitle: "Copyright, licence et liens",
    aboutCardLabel: "Copyright et à propos",
    openPacksFolder: "Ouvrir le dossier des packs",
    openGameFiles: "Ouvrir les fichiers du jeu",
    openSaveFolder: "Ouvrir le dossier de sauvegarde",
    utilitiesAria: "Raccourcis de dossiers",
    openPacksFolderFailed: "Impossible d’ouvrir le dossier des packs. Geometry Dash est-il installé ?",
    openGameFilesFailed: "Impossible d’ouvrir le dossier du jeu. Geometry Dash est-il installé ?",
    openSaveFolderFailed: "Impossible d’ouvrir le dossier de sauvegarde.",
  },
  sections: {
    design: {
      title: "Design et effets",
      subtitle: "Icônes, glow, boutons et particules",
    },
    sheets: {
      title: "Gamesheets",
      subtitle: "Découper, assembler, redimensionner et affiner les sheets",
    },
    batch: {
      title: "Outils de packs",
      subtitle: "Modifier beaucoup de fichiers d’un coup",
    },
  },
  tools: {
    iconEditor: {
      label: "Éditeur d’icônes",
      description: "Modifiez les parties, les couleurs et la position d’une icône.",
    },
    glowMaker: {
      label: "Créateur de glow",
      description: "Ajoutez un glow autour de vos icônes.",
    },
    geodeButtons: {
      label: "Sprites Geode",
      shortLabel: "Sprites Geode",
      description: "Créez le gamesheet des sprites de menu Geode.",
    },
    menuRecolor: {
      label: "Menu Recolor",
      shortLabel: "Recolor",
      description: "Recolor menu sprites with hue bands.",
    },
    menuMaker: {
      label: "Menu Maker",
      shortLabel: "Menu Maker",
      description: "Créez les boutons du menu à partir de vos modèles et symboles.",
    },
    fontMaker: {
      label: "Font Maker",
      shortLabel: "Font Maker",
      description: "Créez des fichiers de police Geometry Dash à partir de n’importe quelle police de votre ordinateur.",
    },
    particleEditor: {
      label: "Éditeur de particules",
      shortLabel: "Particules",
      description: "Créez et ajustez des effets de particules.",
    },
    splitter: {
      label: "Découpeur",
      description: "Découpez un gamesheet en sprites individuels.",
    },
    merger: {
      label: "Fusionneur",
      description: "Réassemblez les sprites en un gamesheet.",
    },
    porter: {
      label: "Portage",
      description: "Créez des versions HD, UHD ou basse qualité d’une sheet.",
    },
    upscaler: {
      label: "Upscaler",
      description: "Rendez les sprites plus nets et plus grands, ou mettez-les à jour pour le jeu le plus récent.",
    },
    randomizer: {
      label: "Randomiseur",
      description: "Mélangez les icônes. Gardez le code pour réutiliser le même mélange.",
    },
    massFx: {
      label: "Mass FX",
      description: "Ajoutez des effets de calque façon Photoshop à toutes les icônes d’un pack.",
    },
    audio: {
      label: "Audio",
      description: "Remplacez la musique et les sons du jeu dans un pack.",
    },
    convertToNewVersion: {
      label: "Convertisseur",
      shortLabel: "Convertisseur",
      description: "Ajoutez les sprites manquants pour qu’un pack fonctionne sur le jeu le plus récent.",
    },
    showcase: {
      label: "Showcase",
      description: "Créez une image soignée de ce qu’un pack change, prête à publier.",
    },
    texturePackInstaller: {
      label: "Installateur de texture packs",
      shortLabel: "Installateur",
      description: "Ajoutez des texture packs à Geometry Dash.",
    },
  },
  appPages: {
    kicker: "App",
    settingsDescription: "Apparence, langue, chemins et mises à jour.",
    aboutDescription: "Version, droits d’auteur et liens.",
    onboardingTitle: "Bienvenue",
    onboardingDescription: "Configuration initiale : langue, style et Geometry Dash.",
  },
  dock: {
    aria: "Outils",
    scrollPrevAria: "Faire défiler les outils vers la gauche",
    scrollNextAria: "Faire défiler les outils vers la droite",
  },
  sidePanel: {
    resizeAria: "Redimensionner le panneau latéral",
    resizeValue: "{{px}} pixels de large",
  },
  mobile: {
    cards: {
      design: {
        name: "Icônes et effets",
        description: "Modifiez icônes, lueurs, sprites de menu et particules.",
      },
      sheets: {
        name: "Découper et assembler",
        description: "Découpez une feuille, fusionnez des sprites ou portez un pack.",
      },
      packs: {
        name: "Mélanger et installer",
        description: "Mélangez des icônes ou installez un pack de textures.",
      },
    },
    openPacks: "Ouvrir les packs",
    openGeodeFiles: "Ouvrir les fichiers Geode",
    storageAccess: "Accès au stockage",
    openReportAria: "Ouvrir le rapport",
    closeSheetAria: "Fermer",
    sectionShortcutAria: "{{section}}, open first tool",
    backAria: "Back",
    showDrawerAria: "Show {{panel}}",
  },
} as const;

export default navigation;
