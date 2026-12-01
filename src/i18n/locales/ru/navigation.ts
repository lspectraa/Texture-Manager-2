import type { AppLocaleResources } from "../../types";

const navigation: AppLocaleResources["navigation"] = {
  applicationAria: "Навигация по приложению",
  title: "Навигация",
  expandPanelAria: "Развернуть панель навигации",
  collapsePanelAria: "Свернуть панель навигации",
  showPanel: "Показать навигацию",
  hidePanel: "Скрыть навигацию",
  home: "Главная",
  homeHint: "Все инструменты",
  settings: "Настройки",
  copyrightAria: "Авторские права и сведения о программе",
  copyrightTitle: "© {{holder}} {{year}}",
  comingSoonBadge: "Скоро",
  comingSoonTitle: "{{tool}} — скоро",
  homeScreen: {
    eyebrow: "Инструменты для текстур",
    title: "Над чем вы хотите поработать?",
    splash: {
      general: [
        "Над чем вы хотите поработать?",
        "Выберите инструмент и начинайте.",
        "Листы, иконки, свечение — что дальше?",
        "Ещё один пак, ещё один день.",
        "Давайте сделаем что-то красивое.",
      ],
      morning: ["Доброе утро. С чего начнём?", "Новый день — какой инструмент?"],
      afternoon: ["Дневная сессия. Что делаем?"],
      evening: ["Вечер в студии. Что в списке?", "Ещё один лист на сегодня?"],
      night: ["Ночной забег по текстурам?", "Иконки могут подождать… или нет."],
      monday: ["Понедельник. Начните с маленькой правки."],
      friday: ["Пятница. Пак до выходных?"],
      weekend: ["Проект на выходные.", "Без спешки — выберите что-то приятное."],
    },
    lead: "Выберите инструмент, чтобы начать. Они сгруппированы по тому, что вы хотите сделать.",
    pathLead: "Наведите курсор на инструмент для предпросмотра. Щёлкните один раз, чтобы открыть.",
    wordmarkCopyright: "{{year}} {{holder}}",
    sectionIndex: "{{index}} · {{count}}",
    toolsReady: "инструментов готово",
    toolsAvailableAria: "Доступно инструментов: {{count}}",
    comingSoonCount: "+{{count}} скоро",
    cardComingSoon: "Скоро",
    aboutTitle: "О программе",
    aboutSubtitle: "Авторские права, лицензия и ссылки",
    aboutCardLabel: "Авторские права и сведения",
    openPacksFolder: "Открыть папку паков",
    openGameFiles: "Открыть файлы игры",
    openSaveFolder: "Открыть папку сохранений",
    utilitiesAria: "Быстрые ярлыки папок",
    openPacksFolderFailed: "Не удалось открыть папку паков. Geometry Dash установлен?",
    openGameFilesFailed: "Не удалось открыть папку игры. Geometry Dash установлен?",
    openSaveFolderFailed: "Не удалось открыть папку сохранений.",
  },
  sections: {
    design: {
      title: "Дизайн и эффекты",
      subtitle: "Иконки, свечение, кнопки и частицы",
    },
    sheets: {
      title: "Gamesheets",
      subtitle: "Разделяйте, собирайте, меняйте размер и улучшайте листы",
    },
    batch: {
      title: "Инструменты для паков",
      subtitle: "Меняйте много файлов сразу",
    },
  },
  tools: {
    iconEditor: {
      label: "Редактор иконок",
      description: "Редактируйте части, цвета и положение иконки.",
    },
    glowMaker: {
      label: "Создание свечения",
      description: "Добавьте свечение вокруг иконок.",
    },
    geodeButtons: {
      label: "Спрайты Geode",
      shortLabel: "Спрайты Geode",
      description: "Соберите gamesheet спрайтов меню Geode.",
    },
    menuRecolor: {
      label: "Menu Recolor",
      shortLabel: "Recolor",
      description: "Recolor menu sprites with hue bands.",
    },
    particleEditor: {
      label: "Редактор частиц",
      shortLabel: "Частицы",
      description: "Создавайте и настраивайте эффекты частиц.",
    },
    splitter: {
      label: "Разделитель",
      description: "Разрежьте gamesheet на отдельные спрайты.",
    },
    merger: {
      label: "Объединитель",
      description: "Соберите спрайты обратно в gamesheet.",
    },
    porter: {
      label: "Конвертер размера",
      description: "Сделайте HD, UHD или низкокачественную версию листа.",
    },
    upscaler: {
      label: "Upscaler",
      description: "Сделайте спрайты чётче и больше или обновите их под новую версию игры.",
    },
    randomizer: {
      label: "Рандомизатор",
      description: "Перемешайте иконки. Сохраните код, чтобы повторить ту же смесь.",
    },
    convertToNewVersion: {
      label: "Конвертер",
      shortLabel: "Конвертер",
      description: "Добавьте недостающие спрайты, чтобы пак работал в новой версии игры.",
    },
    texturePackInstaller: {
      label: "Установщик текстур-паков",
      shortLabel: "Установщик паков",
      description: "Добавьте текстур-паки в Geometry Dash.",
    },
  },
  appPages: {
    kicker: "Приложение",
    settingsDescription: "Оформление, язык, пути и обновления.",
    aboutDescription: "Версия, авторские права и ссылки.",
    onboardingTitle: "Добро пожаловать",
    onboardingDescription: "Первая настройка: язык, стиль и Geometry Dash.",
  },
  dock: {
    aria: "Инструменты",
    scrollPrevAria: "Прокрутить инструменты влево",
    scrollNextAria: "Прокрутить инструменты вправо",
  },
  mobile: {
    cards: {
      design: {
        name: "Иконки и эффекты",
        description: "Редактируйте иконки, свечение, спрайты меню и частицы.",
      },
      sheets: {
        name: "Разрезать и собрать",
        description: "Разрежьте лист, соберите спрайты или портируйте пак.",
      },
      packs: {
        name: "Смешать и установить",
        description: "Смешайте иконки или установите текстурпак.",
      },
    },
    openPacks: "Открыть паки",
    openGeodeFiles: "Открыть файлы Geode",
    storageAccess: "Доступ к хранилищу",
    openReportAria: "Открыть отчёт",
    closeSheetAria: "Закрыть",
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
