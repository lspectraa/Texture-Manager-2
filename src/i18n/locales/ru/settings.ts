import type { AppLocaleResources } from "../../types";

const settings: AppLocaleResources["settings"] = {
  title: "Настройки",
  description: "Измените вид программы, найдите Geometry Dash и задайте настройки инструментов.",
  statusAria: "Состояние настроек",
  themeChip: "Тема: {{theme}}",
  concurrentChip: "Параллельно: {{count}}",
  gdChip: "GD: {{status}}",
  appearance: {
    title: "Внешний вид",
    subtitle:
      "Выберите оформление — этот же выбор будет доступен при первом запуске",
  },
  theme: "Тема",
  /** Home shortcut to the About page. Android still shows it in Settings. */
  aboutLink: "О Texture Manager 2",
  language: {
    title: "Язык",
    subtitle: "Выберите язык интерфейса приложения",
    label: "Язык",
    aria: "Язык",
  },
  background: {
    label: "Фон приложения",
    aria: "Фон приложения",
    random: "Случайный",
    defaultMeta: "По умолчанию",
    opacity: "Прозрачность фона",
    noneFound:
      "Изображения Geometry Dash game_bg_* пока не найдены — укажите правильный путь установки GD, чтобы обнаружить их.",
    custom: {
      label: "Свои фоны",
      aria: "Пользовательские фоны приложения",
      add: "Добавить изображение",
      addTitle: "Выберите фоновое изображение",
      imageFilter: "Изображения",
      empty:
        "Добавьте свои изображения — они переводятся в оттенки серого и кэшируются локально.",
      removeAria: "Удалить {{name}}",
    },
  },
  performance: {
    title: "Производительность",
    subtitle:
      "Количество атласов, обрабатываемых инструментами одновременно по умолчанию",
    concurrentGamesheets: "Одновременно обрабатываемых атласов",
    rangeHint: "1–64",
  },
  cache: {
    title: "Кэш и данные",
    subtitle: "Корневая папка игровых файлов и кэш разделения",
    gameFilesRoot: "Корневая папка игровых файлов",
    splitCache: "Кэш разделения",
    openCacheFolder: "Открыть папку кэша",
    regenerateSpriteIndex: "Пересоздать индекс спрайтов",
    regenerateSpriteIndexHint:
      "Обновляет только листы из sprite-index.json (без полного сканирования Resources).",
    resetDefaults: "Сбросить настройки",
  },
  packBackups: {
    title: "Резервные копии паков",
    subtitle: "Защита паков в библиотеке",
    beforeChanges: "Резервная копия перед изменением пака инструментом",
    beforeChangesHint:
      "Сначала сохраняет копию пака. «Вернуть прошлую версию» в библиотеке восстанавливает её. Хранятся 3 последние копии каждого пака. Включено по умолчанию.",
    toolsHint:
      "«По умолчанию» следует настройке выше, даже если вы измените её позже. «Вкл.» и «Выкл.» действуют только для этого инструмента.",
    followsSettingsHint: "«По умолчанию» следует настройке резервных копий паков в Настройках.",
    beforeTool: "Резервная копия перед запуском «{{tool}}»",
    tools: {
      convertToNewVersion: "Резервная копия перед конвертацией",
      porterSplitter: "Резервная копия перед портированием",
    },
    toolPage: {
      label: "Сначала сделать копию пака",
      on:
        "Папка вывода находится в паке «{{name}}» из библиотеки. Перед запуском инструмента сохраняется копия пака. «Вернуть прошлую версию» в библиотеке восстанавливает её.",
      off:
        "Папка вывода находится в паке «{{name}}» из библиотеки. Копия не сохраняется, поэтому изменения инструмента нельзя будет отменить.",
      notNeeded:
        "Папка вывода находится в паке «{{name}}» из библиотеки. Этот инструмент пишет в новую папку и не трогает файлы пака, поэтому резервная копия не создаётся.",
    },
    modes: {
      defaultOn: "По умолчанию (вкл.)",
      defaultOff: "По умолчанию (выкл.)",
      on: "Вкл.",
      off: "Выкл.",
    },
  },
  geometryDash: {
    title: "Geometry Dash",
    subtitle:
      "Установка Steam, используемая для стандартных Resources и путей Geode",
    subtitleMobile: "Папка media Geode для паков и «Спрайтов Geode»",
    notFound: "Не найдено",
    manualOverride: "Указано вручную",
    autoDetected: "Обнаружено автоматически",
    overrideActive: "Используется путь, указанный вручную",
    detectedPathAvailable: "Обнаруженный путь доступен",
    noAutoDetect: "Автоматический поиск не дал результатов",
    installLocation: "Расположение установки",
    browseHint:
      "Выберите папку Geometry Dash либо установите игру через Steam и повторите поиск.",
    androidHint:
      "Looks for Geode at Android/media/com.geode.launcher/game/geode. Grant all-files access if detection fails, then tap Re-detect.",
    grantAllFilesAccess: "Grant all-files access",
    applyPath: "Применить путь",
    clearOverride: "Сбросить указанный путь",
    redetect: "Найти снова",
  },
  updates: {
    title: "Обновления",
    subtitle:
      "Проверка GitHub Releases на наличие версию Texture Manager 2",
    checkForUpdates: "Проверить обновления",
    checking: "Проверка…",
    upToDate: "У вас установлена последняя версия (v{{version}}).",
    available: "Доступна версия {{version}} (у вас v{{current}}).",
    unsupported:
      "Проверка обновлений доступна только в установленном приложении.",
    checkFailed: "Не удалось проверить обновления. {{error}}",
    installBlocked:
      "Дождитесь завершения текущей операции перед установкой обновления.",
    androidUnavailable: "Updates are installed from the store or a new APK on Android.",
    androidInstallHint:
      "Android will ask permission to install updates from this app if not already allowed.",
    installPermissionRequired:
      "Allow installs from Texture Manager 2 in system settings, then try again.",
    integrityFailed: "The downloaded update failed integrity verification.",
    installing: "Загрузка и установка…",
    downloading: "Загрузка обновления… {{percent}}%",
    installAndRestart: "Установить и перезапустить",
    installApk: "Download and install",
    availableTitle: "Доступно обновление",
    availableMeta:
      "Установите и перезапустите, чтобы перейти с v{{current}} на v{{version}}.",
    availableMetaAndroid:
      "Download the APK, then confirm the system install prompt.",
    waitForOperation:
      "Дождитесь завершения текущей операции перед установкой.",
    later: "Позже",
    dismiss: "Скрыть обновление",
  },
  saveFailed: "Не удалось сохранить языковые настройки. {{error}}",
};

export default settings;
