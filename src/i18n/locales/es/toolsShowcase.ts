import type { AppLocaleResources } from "../../types";

/** The Showcase part of the `tools` texts. The engine writes some of them on the picture. */
const showcase: AppLocaleResources["tools"]["showcase"] = {
  pack: {
    title: "Pack",
    library: "De la biblioteca",
    choose: "Elige un pack…",
    folder: "Carpeta del pack",
    reading: "Leyendo el pack…",
    progress: "Leyendo el pack: {{done}} de {{total}}",
    stop: "Detener",
    again: "Leer otra vez",
    compared: "Todo lo que se muestra es distinto de tu Geometry Dash.",
    unchanged_one: "{{count}} pieza es igual que en tu Geometry Dash y no se incluye.",
    unchanged_other: "{{count}} piezas son iguales que en tu Geometry Dash y no se incluyen.",
    notCompared:
      "No se encontró Geometry Dash, así que no se pudo comparar el pack. También se muestra lo que el pack no cambia.",
    openSettings: "Abrir Ajustes",
    unreadable_one: "No se pudo leer {{count}} archivo",
    unreadable_other: "No se pudieron leer {{count}} archivos",
  },
  layout: {
    title: "Formato",
    presets: {
      fullSheet: "Hoja completa",
      thumbnail: "Miniatura",
      square: "Cuadrado",
      tall: "Vertical",
    },
    hints: {
      fullSheet: "1920 píxeles de ancho y tan alta como necesite el pack.",
      thumbnail: "1280 × 720, para YouTube.",
      square: "1080 × 1080, para redes sociales.",
      tall: "1080 × 1920, para móviles e historias.",
    },
  },
  contents: {
    title: "Contenido",
    count: "{{name}} ({{count}})",
  },
  sections: {
    icons: "Iconos",
    buttons: "Botones",
    sprites: "Sprites del menú",
    fonts: "Fuentes",
    backgrounds: "Fondos",
    grounds: "Suelos",
  },
  iconTypes: {
    cube: "Cubo",
    ship: "Nave",
    ball: "Bola",
    ufo: "OVNI",
    wave: "Onda",
    robot: "Robot",
    spider: "Araña",
    swing: "Swing",
    jetpack: "Jetpack",
  },
  text: {
    title: "Título",
    name: "Nombre del pack",
    byline: "Línea del autor",
    bylineOf: "por {{author}}",
    packImage: "Imagen del pack",
    noPackImage: "Este pack no tiene pack.png.",
    watermark: "Marca de agua",
    watermarkHint: "Una línea pequeña que dice “{{text}}”.",
  },
  watermark: "Hecho con Texture Manager 2",
  background: {
    title: "Fondo de la imagen",
    style: "Estilo",
    kinds: {
      gradient: "Degradado",
      solid: "Liso",
      pack: "Del pack",
    },
    color: "Color",
    top: "Primer color",
    bottom: "Segundo color",
    packHint: "Un fondo del pack, desenfocado.",
    lacksPack: "Este pack no tiene un fondo propio, así que se usa el degradado.",
  },
  iconColors: {
    title: "Colores de los iconos",
    primary: "Primario",
    secondary: "Secundario",
    glow: "Brillo",
    glowHint: "En el color secundario, como en el juego.",
  },
  preview: {
    title: "Vista previa",
    view: "Tamaño de la vista previa",
    whole: "Imagen entera",
    width: "Ancho completo",
    alt: "Showcase de {{name}}",
    drawing: "Dibujando la imagen…",
    choosePack: "Elige un pack para crear una imagen de lo que cambia.",
    notRead: "No se pudo leer el pack.",
    nothingChanged:
      "Este pack no tiene iconos, sprites del menú, fuentes, fondos ni suelos distintos de los de tu Geometry Dash.",
    nothingFound:
      "En esta carpeta no se encontraron iconos, sprites del menú, fuentes, fondos ni suelos.",
  },
  export: {
    format: "Formato",
    size: "Tamaño en píxeles",
    button: "Exportar…",
    saving: "Guardando…",
    dialogTitle: "Guardar el showcase",
    filters: {
      png: "Imagen PNG",
      jpg: "Imagen JPG",
    },
    saved: "Guardado: {{file}} ({{width}} × {{height}}, {{megabytes}} MB)",
    openFolder: "Abrir carpeta",
    failed: "No se guardó la imagen. {{reason}}",
    untouched: "Solo se guarda la imagen. Los archivos del pack no cambian.",
  },
  errors: {
    unknown: "Algo salió mal.",
    packMissing: "No hay ninguna carpeta en esta ruta.",
    tooManyFiles:
      "Esta carpeta tiene demasiados archivos. Elige la carpeta de un solo pack de texturas.",
    noPack: "El pack ya no está abierto. Léelo otra vez.",
    sizeMissing: "Esta imagen es demasiado grande para ese tamaño. Elige uno menor.",
    insidePack: "Elige un lugar fuera de la carpeta del pack.",
    folderInTheWay: "Ya hay una carpeta con este nombre.",
    saveFolderMissing: "La carpeta donde guardar no existe.",
    cancelled: "Se detuvo la lectura.",
    desktopOnly:
      "Showcase solo está en la aplicación de escritorio. Abre Texture Manager 2 en un ordenador para usarlo.",
  },
};

export default showcase;
