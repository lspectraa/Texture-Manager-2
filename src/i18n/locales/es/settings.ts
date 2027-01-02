import type { AppLocaleResources } from "../../types";

const settings: AppLocaleResources["settings"] = {
  title: "Configuración",
  description: "Cambia el aspecto de la app, encuentra Geometry Dash y define los ajustes de las herramientas.",
  statusAria: "Estado de la configuración",
  themeChip: "Tema {{theme}}",
  concurrentChip: "{{count}} simultáneos",
  gdChip: "GD {{status}}",
  appearance: {
    title: "Apariencia",
    subtitle:
      "Elige una apariencia; este mismo selector se usará durante la configuración inicial",
  },
  theme: "Tema",
  /** Home shortcut to the About page. Android still shows it in Settings. */
  aboutLink: "Acerca de Texture Manager 2",
  language: {
    title: "Idioma",
    subtitle: "Idioma de la app",
    label: "Idioma",
    aria: "Idioma",
  },
  background: {
    label: "Fondo de la aplicación",
    aria: "Fondo de la aplicación",
    random: "Aleatorio",
    defaultMeta: "Predeterminado",
    opacity: "Opacidad del fondo",
    noneFound: "Aún no hay fondos del juego. Elige tu carpeta de Geometry Dash para cargarlos.",
    custom: {
      label: "Fondos personalizados",
      aria: "Fondos personalizados de la aplicación",
      add: "Añadir imagen",
      addTitle: "Elige una imagen de fondo",
      imageFilter: "Imágenes",
      empty: "Añade tus propias imágenes. Se guardan aquí en escala de grises.",
      removeAria: "Eliminar {{name}}",
    },
  },
  performance: {
    title: "Rendimiento",
    subtitle: "Cuántas hojas trabajan las herramientas a la vez",
    concurrentGamesheets: "Hojas a la vez",
    rangeHint: "1–64",
  },
  cache: {
    title: "Caché y datos",
    subtitle: "Dónde se guardan los archivos del juego en caché",
    gameFilesRoot: "Carpeta de archivos del juego",
    splitCache: "Caché de división",
    openCacheFolder: "Abrir carpeta de caché",
    regenerateSpriteIndex: "Regenerar índice de sprites",
    regenerateSpriteIndexHint:
      "Reconstruye la lista de hojas que ya indexaste. No recorre toda la carpeta del juego.",
    resetDefaults: "Restablecer valores predeterminados",
  },
  packBackups: {
    title: "Copias de seguridad de packs",
    subtitle: "Protege los packs de tu biblioteca",
    beforeChanges: "Copia de seguridad antes de que una herramienta cambie un pack",
    beforeChangesHint:
      "Guarda antes una copia del pack. “Restaurar versión anterior” en la biblioteca la recupera. Se conservan las 3 últimas copias de cada pack. Activado por defecto.",
    toolsHint:
      "“Predeterminado” sigue el ajuste de arriba, también si lo cambias más tarde. “Sí” y “No” solo se aplican a esa herramienta.",
    followsSettingsHint: "“Predeterminado” sigue el ajuste de copias de seguridad de packs en Ajustes.",
    beforeTool: "Copia de seguridad antes de ejecutar {{tool}}",
    tools: {
      convertToNewVersion: "Copia de seguridad antes de Convertir",
      porterSplitter: "Copia de seguridad antes de Port",
    },
    toolPage: {
      label: "Primero, copia de seguridad del pack",
      on:
        "La carpeta de salida está en el pack “{{name}}” de la biblioteca. Se guarda una copia del pack antes de ejecutar la herramienta. “Restaurar versión anterior” en la biblioteca la recupera.",
      off:
        "La carpeta de salida está en el pack “{{name}}” de la biblioteca. No se guarda ninguna copia, así que los cambios de la herramienta no se pueden deshacer.",
      notNeeded:
        "La carpeta de salida está en el pack “{{name}}” de la biblioteca. Esta herramienta escribe en una carpeta nueva y no toca los archivos del pack, así que no se hace copia de seguridad.",
    },
    modes: {
      defaultOn: "Predeterminado (sí)",
      defaultOff: "Predeterminado (no)",
      on: "Sí",
      off: "No",
    },
  },
  geometryDash: {
    title: "Geometry Dash",
    subtitle: "La carpeta de Geometry Dash usada para archivos del juego y Geode",
    subtitleMobile: "Carpeta media de Geode usada para packs y Sprites de Geode",
    notFound: "No encontrado",
    manualOverride: "Configuración manual",
    autoDetected: "Detectado automáticamente",
    overrideActive: "Configuración manual activa",
    detectedPathAvailable: "Ruta detectada disponible",
    noAutoDetect: "Sin resultado de detección automática",
    installLocation: "Ubicación de instalación",
    browseHint:
      "Busca la carpeta de Geometry Dash o instálalo mediante Steam y vuelve a detectarlo.",
    androidHint:
      "Looks for Geode at Android/media/com.geode.launcher/game/geode. Grant all-files access if detection fails, then tap Re-detect.",
    grantAllFilesAccess: "Grant all-files access",
    applyPath: "Aplicar ruta",
    clearOverride: "Borrar configuración manual",
    redetect: "Volver a detectar",
  },
  updates: {
    title: "Actualizaciones",
    subtitle: "Comprueba si hay una versión más reciente",
    checkForUpdates: "Buscar actualizaciones",
    checking: "Buscando…",
    upToDate: "Tienes la versión más reciente (v{{version}}).",
    available: "La versión {{version}} está disponible (tienes la v{{current}}).",
    unsupported:
      "La comprobación de actualizaciones requiere la aplicación de escritorio instalada.",
    checkFailed: "No se pudieron buscar actualizaciones. {{error}}",
    installBlocked:
      "Termina la operación actual antes de instalar una actualización.",
    androidUnavailable: "Updates are installed from the store or a new APK on Android.",
    androidInstallHint:
      "Android will ask permission to install updates from this app if not already allowed.",
    installPermissionRequired:
      "Allow installs from Texture Manager 2 in system settings, then try again.",
    integrityFailed: "The downloaded update failed integrity verification.",
    installing: "Descargando e instalando…",
    downloading: "Descargando actualización… {{percent}}%",
    installAndRestart: "Instalar y reiniciar",
    installApk: "Download and install",
    availableTitle: "Actualización disponible",
    availableMeta: "Instala y reinicia para pasar de v{{current}} a v{{version}}.",
    availableMetaAndroid:
      "Download the APK, then confirm the system install prompt.",
    waitForOperation: "Termina la operación actual antes de instalar.",
    later: "Más tarde",
    dismiss: "Descartar actualización",
  },
  saveFailed: "No se pudo guardar la preferencia de idioma. {{error}}",
};

export default settings;
