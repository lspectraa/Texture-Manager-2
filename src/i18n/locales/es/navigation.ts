import type { AppLocaleResources } from "../../types";

const navigation: AppLocaleResources["navigation"] = {
  applicationAria: "Navegación de la aplicación",
  title: "Navegación",
  expandPanelAria: "Expandir el panel de navegación",
  collapsePanelAria: "Contraer el panel de navegación",
  showPanel: "Mostrar navegación",
  hidePanel: "Ocultar navegación",
  home: "Inicio",
  homeHint: "Todas las herramientas",
  settings: "Configuración",
  copyrightAria: "Derechos de autor y acerca de",
  copyrightTitle: "© {{holder}} {{year}}",
  comingSoonBadge: "Pronto",
  comingSoonTitle: "{{tool}} — próximamente",
  homeScreen: {
    eyebrow: "Herramientas de texturas",
    title: "¿En qué te gustaría trabajar?",
    splash: {
      general: [
        "¿En qué te gustaría trabajar?",
        "Elige una herramienta y empieza.",
        "Hojas, iconos, brillo — ¿qué sigue?",
        "Otro pack, otro día.",
        "Vamos a dejar algo bonito.",
      ],
      morning: ["Buenos días. ¿Qué va primero?", "Empezamos — ¿qué herramienta?"],
      afternoon: ["Sesión de tarde. ¿Qué estamos haciendo?"],
      evening: ["Tarde de estudio. ¿Qué hay en la lista?", "¿Una hoja más antes de terminar?"],
      night: ["¿Sesión nocturna de texturas?", "Los iconos pueden esperar… o no."],
      monday: ["Lunes. Empieza con un cambio pequeño."],
      friday: ["Viernes. ¿Un pack más antes del fin de semana?"],
      weekend: ["Proyecto de fin de semana.", "Sin prisa — elige algo divertido."],
    },
    lead: "Elige una herramienta para empezar. Están agrupadas por lo que quieres hacer.",
    pathLead: "Pasa el cursor sobre una herramienta para ver una vista previa. Haz clic una vez para entrar.",
    wordmarkCopyright: "{{year}} {{holder}}",
    sectionIndex: "{{index}} · {{count}}",
    toolsReady: "herramientas listas",
    toolsAvailableAria: "{{count}} herramientas disponibles",
    comingSoonCount: "+{{count}} próximamente",
    cardComingSoon: "Próximamente",
    aboutTitle: "Acerca de",
    aboutSubtitle: "Copyright, licencia y enlaces",
    aboutCardLabel: "Copyright y acerca de",
    openPacksFolder: "Abrir carpeta de packs",
    openGameFiles: "Abrir archivos del juego",
    openSaveFolder: "Abrir carpeta de guardado",
    utilitiesAria: "Accesos rápidos a carpetas",
    openPacksFolderFailed: "No se pudo abrir la carpeta de packs. ¿Está instalado Geometry Dash?",
    openGameFilesFailed: "No se pudo abrir la carpeta del juego. ¿Está instalado Geometry Dash?",
    openSaveFolderFailed: "No se pudo abrir la carpeta de guardado.",
  },
  sections: {
    design: {
      title: "Diseño y efectos",
      subtitle: "Iconos, brillo, botones y partículas",
    },
    sheets: {
      title: "Gamesheets",
      subtitle: "Divide, combina, redimensiona y mejora las hojas",
    },
    batch: {
      title: "Herramientas de packs",
      subtitle: "Cambia muchos archivos a la vez",
    },
  },
  tools: {
    iconEditor: {
      label: "Editor de iconos",
      description: "Edita las partes, colores y posición de un icono.",
    },
    glowMaker: {
      label: "Creador de brillo",
      description: "Añade un brillo alrededor de tus iconos.",
    },
    geodeButtons: {
      label: "Sprites de Geode",
      shortLabel: "Sprites de Geode",
      description: "Crea el gamesheet de sprites de menú de Geode.",
    },
    menuRecolor: {
      label: "Menu Recolor",
      shortLabel: "Recolor",
      description: "Recolor menu sprites with hue bands.",
    },
    particleEditor: {
      label: "Editor de partículas",
      shortLabel: "Partículas",
      description: "Crea y ajusta efectos de partículas.",
    },
    splitter: {
      label: "Divisor",
      description: "Corta un gamesheet en sprites individuales.",
    },
    merger: {
      label: "Combinador",
      description: "Junta los sprites otra vez en un gamesheet.",
    },
    porter: {
      label: "Adaptador",
      description: "Crea versiones HD, UHD o de baja calidad de una hoja.",
    },
    upscaler: {
      label: "Upscaler",
      description: "Haz los sprites más nítidos y grandes, o actualízalos para el juego más reciente.",
    },
    randomizer: {
      label: "Aleatorizador",
      description: "Mezcla iconos. Guarda el código para reutilizar la misma mezcla.",
    },
    convertToNewVersion: {
      label: "Conversor",
      shortLabel: "Conversor",
      description: "Añade sprites que faltan para que el pack funcione en el juego más reciente.",
    },
    texturePackInstaller: {
      label: "Instalador de paquetes de texturas",
      shortLabel: "Instalador de paquetes",
      description: "Añade paquetes de texturas a Geometry Dash.",
    },
  },
  appPages: {
    kicker: "App",
    settingsDescription: "Apariencia, idioma, rutas y actualizaciones.",
    aboutDescription: "Versión, copyright y enlaces.",
    onboardingTitle: "Bienvenida",
    onboardingDescription: "Configuración inicial de idioma, estilo y Geometry Dash.",
  },
  dock: {
    aria: "Herramientas",
    scrollPrevAria: "Desplazar herramientas a la izquierda",
    scrollNextAria: "Desplazar herramientas a la derecha",
  },
  mobile: {
    cards: {
      design: {
        name: "Iconos y efectos",
        description: "Edita iconos, brillos, sprites del menú y partículas.",
      },
      sheets: {
        name: "Cortar y unir",
        description: "Corta una hoja, une sprites o porta un pack.",
      },
      packs: {
        name: "Mezclar e instalar",
        description: "Mezcla iconos o instala un pack de texturas.",
      },
    },
    openPacks: "Abrir packs",
    openGeodeFiles: "Abrir archivos de Geode",
    storageAccess: "Acceso al almacenamiento",
    openReportAria: "Abrir informe",
    closeSheetAria: "Cerrar",
    sectionShortcutAria: "{{section}}, open first tool",
    expandAllToolsAria: "Show all tools",
    closeGridAria: "Close tools",
    allToolsTitle: "All tools",
    backAria: "Back",
    closeDrawerAria: "Close side panel",
    showDrawerAria: "Show {{panel}}",
    hideDrawerAria: "Hide {{panel}}",
    editorSurfacesAria: "Editor views",
    geodeBackToFamilies: "Back to families",
  },
} as const;

export default navigation;
