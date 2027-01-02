import type { AppLocaleResources } from "../../types";

const errors: AppLocaleResources["errors"] = {
  defaults: {
    loadFailed:
      "No se pudieron cargar los valores predeterminados de la fase desde el backend.",
    unexpectedLoadFailure:
      "Ocurrió un error inesperado al cargar los valores predeterminados.",
  },
  runtime: {
    folderPickerUnavailable:
      "El selector de carpetas está disponible en el entorno de ejecución de Tauri.",
    filePickerUnavailable:
      "El selector de archivos solo está disponible en el entorno de ejecución de Tauri.",
    importFailed: "Could not import the selected files into the app.",
    upscalerAndroidUnavailable: "Upscaler is not available on Android.",
    geodeSpritesRuntimeRequired:
      "La herramienta Sprites de Geode solo está disponible en el entorno de ejecución de Tauri.",
  },
  validation: {
    splitterPathsRequired:
      "El Divisor requiere los directorios de entrada y salida.",
    porterPathsRequired:
      "El Adaptador requiere los directorios de entrada y salida.",
    upscalerPathsRequired: "Upscaler requires both input and output directories.",
    upscalerVersionRequired:
      "Upscaler convert-to-latest requires a previous game version.",
    mergerPathsRequired:
      "El Combinador requiere los directorios de entrada y salida.",
    glowMakerPathsRequired:
      "El Creador de brillo requiere los directorios de entrada y salida.",
    convertPathsRequired:
      "El Conversor requiere los directorios de entrada y salida.",
    convertVersionRequired:
      "El Conversor requiere una versión anterior del juego.",
    randomizerPathsRequired:
      "El Aleatorizador requiere los directorios de entrada y salida.",
    massFxPathsRequired: "Mass FX requiere los directorios de entrada y salida.",
    massFxNoEffect:
      "Activa al menos un efecto, o cambia las opciones de fusión, antes de ejecutar Mass FX.",
    massFxNoSpriteType: "Activa al menos un tipo de sprite antes de ejecutar Mass FX.",
    geodeButtonsPathsRequired:
      "La herramienta Sprites de Geode requiere los directorios de entrada y salida.",
    menuRecolorPathsRequired: "Menu Recolor requires both input and output directories.",
    operationRequestMissing: "No se creó ninguna solicitud de operación.",
  },
  operation: {
    cancelled: "Operación cancelada.",
    backendExecutionFailed:
      "No se pudo ejecutar la operación mediante el backend. {{error}}",
  },
  geodeButtons: {
    gameFilesNotFound:
      "No se pudieron resolver los archivos de juego de geode.loader. Establece TM_GEOMETRY_DASH_DIR o instala Geometry Dash + Geode mediante Steam.",
    gameFilesNotFoundMobile:
      "Could not resolve geode.loader under Android/media/com.geode.launcher/game/geode. Grant all-files access, then Re-detect.",
    resolveDefaultInputFailed:
      "No se pudo resolver la entrada predeterminada.",
    blankSheetNotFound:
      "No se pudo encontrar BlankSheet automáticamente en geode.loader (ni en el directorio de entrada seleccionado).",
    autoSelectPlistFailed: "No se pudo seleccionar el plist automáticamente.",
    readTargetFramesFailed:
      "No se pudieron leer los fotogramas de destino.",
    imageLoadFailed: "no se pudo cargar la imagen",
  },
  packInstaller: {
    geometryDashRequired:
      "No se encontró la ruta de Geometry Dash. Configúrala en Ajustes (o instala GD + Geode vía Steam) antes de instalar packs.",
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
    browseSpritesFailed: "No se pudieron leer los sprites de este pack.",
    openInFailed: "No se pudo abrir “{{file}}” en “{{app}}”.",
    openInChooseFailed: "Esta app no se puede usar.",
    saveSpriteFailed: "No se pudo guardar el sprite.",
    exportZipFailed: "No se pudo exportar el pack.",
    duplicateFailed: "No se pudo duplicar el pack.",
    restoreFailed: "No se pudo restaurar la versión anterior.",
    splitOutputRequired: "Choose an output folder before splitting the pack.",
    metadataInvalid: "pack.json is missing required fields (textureldr, name, id, version, author).",
    metadataNoPackJson: "This pack has no pack.json file.",
    reselectArchive:
      "Los archivos extraídos ya se movieron. Elige el archivo de nuevo para reintentar la instalación.",
  },
  iconEditor: {
    decodeFrameFailed:
      "No se pudo decodificar la imagen del fotograma extraído.",
    allocateCanvasFailed:
      "No se pudo asignar el lienzo para el fotograma extraído.",
    loadSheetFailed: "No se pudo cargar la hoja de iconos.",
    runtimeUnavailable:
      "El editor de iconos solo está disponible en el entorno de ejecución de Tauri.",
    savePlistFailed: "No se pudieron guardar los cambios del plist.",
    renameSheetFailed:
      "No se pudo cambiar el nombre de los archivos de la hoja.",
    swapNamesFailed: "No se pudieron intercambiar los nombres de las hojas.",
    saveCopyFailed: "No se pudo guardar la copia de la hoja.",
    textureImportUnavailable:
      "La importación de texturas solo está disponible en el entorno de ejecución de Tauri.",
    inferStemFailed:
      "No se pudo deducir la raíz del icono a partir del plist. Se esperaban nombres de fotogramas como {type}_{number}_001, {type}_{number}_2_001, {type}_{number}_3_001, {type}_{number}_glow_001 o {type}_{number}_extra_001.",
    robotExtraUnsupported:
      "Extra solo es compatible con la cabeza del robot.",
    spiderExtraUnsupported:
      "Extra solo es compatible con el cuerpo de la araña (parte 01).",
    importTextureFailed: "No se pudo importar la textura.",
    noVisibleLayers:
      "No hay capas visibles del icono disponibles para exportar.",
    noVisibleLayersDetail:
      "Asigna al menos un fotograma (por ejemplo, primario) antes de descargar.",
    stageUnavailable:
      "No se pudo acceder al escenario del icono para exportarlo.",
    stageUnavailableDetail:
      "La referencia del elemento del escenario era nula al preparar la descarga.",
    noRenderedLayers:
      "No hay capas renderizadas del icono disponibles para exportar.",
    noRenderedLayersDetail:
      "Los límites DOM de la capa estaban vacíos al preparar el PNG del icono.",
    exportPngFailed: "No se pudo exportar el PNG del icono.",
    cause: "Causa: {{cause}}",
  },
};

export default errors;
