const settings = {
  title: "Paramètres",
  description: "Changez l’apparence de l’appli, trouvez Geometry Dash et réglez les outils.",
  statusAria: "État des paramètres",
  themeChip: "Thème {{theme}}",
  concurrentChip: "{{count}} en parallèle",
  gdChip: "GD {{status}}",
  appearance: {
    title: "Apparence",
    subtitle: "Choisissez un style",
  },
  theme: "Thème",
  /** Home shortcut to the About page. Android still shows it in Settings. */
  aboutLink: "À propos de Texture Manager 2",
  language: {
    title: "Langue",
    subtitle: "Langue de l’appli",
    label: "Langue",
    aria: "Langue",
  },
  background: {
    label: "Arrière-plan de l’application",
    aria: "Arrière-plan de l’application",
    random: "Aléatoire",
    defaultMeta: "Par défaut",
    opacity: "Opacité de l’arrière-plan",
    noneFound: "Aucun fond de jeu trouvé. Indiquez votre dossier Geometry Dash pour les charger.",
    custom: {
      label: "Arrière-plans personnalisés",
      aria: "Arrière-plans personnalisés de l’application",
      add: "Ajouter une image",
      addTitle: "Choisir une image d’arrière-plan",
      imageFilter: "Images",
      empty: "Ajoutez vos propres images. Elles sont enregistrées ici en niveaux de gris.",
      removeAria: "Supprimer {{name}}",
    },
  },
  performance: {
    title: "Performance",
    subtitle: "Combien de sheets les outils traitent en même temps",
    concurrentGamesheets: "Sheets à la fois",
    rangeHint: "1–64",
  },
  cache: {
    title: "Cache et données",
    subtitle: "Où sont stockés les fichiers de jeu en cache",
    gameFilesRoot: "Dossier des fichiers du jeu",
    splitCache: "Cache de découpe",
    openCacheFolder: "Ouvrir le dossier de cache",
    regenerateSpriteIndex: "Régénérer l’index des sprites",
    regenerateSpriteIndexHint:
      "Reconstruit la liste des sheets déjà indexées. Ne parcourt pas tout le dossier du jeu.",
    resetDefaults: "Rétablir les valeurs par défaut",
  },
  packBackups: {
    title: "Sauvegardes des packs",
    subtitle: "Protège les packs de votre bibliothèque",
    beforeChanges: "Sauvegarder avant qu’un outil modifie un pack",
    beforeChangesHint:
      "Enregistre d’abord une copie du pack. « Restaurer la version précédente » dans la bibliothèque la récupère. Les 3 dernières copies de chaque pack sont conservées. Activé par défaut.",
    toolsHint:
      "« Par défaut » suit le réglage ci-dessus, même si vous le changez plus tard. « Oui » et « Non » ne concernent que cet outil.",
    followsSettingsHint: "« Par défaut » suit le réglage des sauvegardes de packs dans les Paramètres.",
    beforeTool: "Sauvegarder avant de lancer {{tool}}",
    tools: {
      convertToNewVersion: "Sauvegarder avant la conversion",
      porterSplitter: "Sauvegarder avant le portage",
    },
    toolPage: {
      label: "Sauvegarder d’abord le pack",
      on:
        "Le dossier de sortie est dans le pack « {{name}} » de la bibliothèque. Une copie du pack est enregistrée avant le lancement de l’outil. « Restaurer la version précédente » dans la bibliothèque la récupère.",
      off:
        "Le dossier de sortie est dans le pack « {{name}} » de la bibliothèque. Aucune copie n’est enregistrée : les modifications de l’outil ne pourront pas être annulées.",
      notNeeded:
        "Le dossier de sortie est dans le pack « {{name}} » de la bibliothèque. Cet outil écrit dans un nouveau dossier et laisse les fichiers du pack tels quels : aucune sauvegarde n’est faite.",
    },
    modes: {
      defaultOn: "Par défaut (oui)",
      defaultOff: "Par défaut (non)",
      on: "Oui",
      off: "Non",
    },
  },
  geometryDash: {
    title: "Geometry Dash",
    subtitle: "Le dossier Geometry Dash utilisé pour les fichiers du jeu et Geode",
    subtitleMobile: "Dossier media de Geode utilisé pour les packs et Sprites Geode",
    notFound: "Introuvable",
    manualOverride: "Remplacement manuel",
    autoDetected: "Détecté automatiquement",
    overrideActive: "Remplacement actif",
    detectedPathAvailable: "Chemin détecté disponible",
    noAutoDetect: "Aucun résultat de détection automatique",
    installLocation: "Emplacement de l’installation",
    browseHint:
      "Accédez à votre dossier Geometry Dash, ou installez-le via Steam puis relancez la détection.",
    androidHint:
      "Looks for Geode at Android/media/com.geode.launcher/game/geode. Grant all-files access if detection fails, then tap Re-detect.",
    grantAllFilesAccess: "Grant all-files access",
    applyPath: "Appliquer le chemin",
    clearOverride: "Effacer le remplacement",
    redetect: "Détecter à nouveau",
  },
  updates: {
    title: "Mises à jour",
    subtitle: "Voir si une version plus récente est disponible",
    checkForUpdates: "Rechercher des mises à jour",
    checking: "Vérification…",
    upToDate: "Vous utilisez la dernière version (v{{version}}).",
    available: "La version {{version}} est disponible (vous avez la v{{current}}).",
    unsupported: "La recherche de mises à jour nécessite l’application de bureau installée.",
    checkFailed: "Impossible de rechercher des mises à jour. {{error}}",
    installBlocked: "Terminez l’opération en cours avant d’installer une mise à jour.",
    androidUnavailable: "Updates are installed from the store or a new APK on Android.",
    androidInstallHint:
      "Android will ask permission to install updates from this app if not already allowed.",
    installPermissionRequired:
      "Allow installs from Texture Manager 2 in system settings, then try again.",
    integrityFailed: "The downloaded update failed integrity verification.",
    installing: "Téléchargement et installation…",
    downloading: "Téléchargement de la mise à jour… {{percent}} %",
    installAndRestart: "Installer et redémarrer",
    installApk: "Download and install",
    availableTitle: "Mise à jour disponible",
    availableMeta: "Installez et redémarrez pour passer de la v{{current}} à la v{{version}}.",
    availableMetaAndroid:
      "Download the APK, then confirm the system install prompt.",
    waitForOperation: "Terminez l’opération en cours avant d’installer.",
    later: "Plus tard",
    dismiss: "Ignorer la mise à jour",
  },
  saveFailed: "Impossible d’enregistrer la préférence de langue. {{error}}",
} as const;

export default settings;
