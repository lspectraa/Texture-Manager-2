const navigation = {
  title: "导航",
  showPanel: "显示导航",
  hidePanel: "隐藏导航",
  home: "主页",
  settings: "设置",
  copyrightAria: "版权与关于",
  copyrightTitle: "© {{holder}} {{year}}",
  comingSoonTitle: "{{tool}} — 即将推出",
  homeScreen: {
    eyebrow: "贴图工具",
    title: "你想做点什么？",
    splash: {
      general: [
        "你想做点什么？",
        "选个工具，直接开始。",
        "图集、图标、光晕 — 接下来呢？",
        "又是一个包，又是一天。",
        "来做点好看的。",
      ],
      morning: ["早上好。先做哪件？", "新的一天 — 用哪个工具？"],
      afternoon: ["下午开工。我们在做什么？"],
      evening: ["晚上的工作室。清单上还有什么？", "再做一张再收工？"],
      night: ["深夜贴图局？", "图标可以等……也可以不等。"],
      monday: ["周一。先从小改动开始。"],
      friday: ["周五。周末前再收一个包？"],
      weekend: ["周末项目。", "不着急 — 选点有意思的。"],
    },
    pathLead: "鼠标悬停在工具上可预览，单击一次即可进入。",
    wordmarkCopyright: "{{year}} {{holder}}",
    sectionIndex: "{{index}} · {{count}}",
    toolsReady: "个工具已就绪",
    toolsAvailableAria: "有 {{count}} 个工具可用",
    comingSoonCount: "还有 {{count}} 个即将推出",
    cardComingSoon: "即将推出",
    aboutTitle: "关于",
    aboutSubtitle: "版权、许可与链接",
    aboutCardLabel: "版权与关于",
    openPacksFolder: "打开材质包文件夹",
    openGameFiles: "打开游戏文件",
    openSaveFolder: "打开存档文件夹",
    utilitiesAria: "文件夹快捷方式",
    openPacksFolderFailed: "无法打开材质包文件夹。是否已安装 Geometry Dash？",
    openGameFilesFailed: "无法打开游戏文件文件夹。是否已安装 Geometry Dash？",
    openSaveFolderFailed: "无法打开存档文件夹。",
  },
  sections: {
    design: {
      title: "设计与特效",
      subtitle: "图标、光晕、按钮和粒子",
    },
    sheets: {
      title: "Gamesheets",
      subtitle: "拆分、合并、缩放并锐化图集",
    },
    batch: {
      title: "材质包工具",
      subtitle: "一次改很多文件",
    },
  },
  tools: {
    iconEditor: {
      label: "图标编辑器",
      description: "编辑图标的部件、颜色和位置。",
    },
    glowMaker: {
      label: "光晕生成器",
      description: "给图标加上一圈光晕。",
    },
    geodeButtons: {
      label: "Geode 精灵图",
      shortLabel: "Geode 精灵图",
      description: "制作 Geode 菜单精灵图的图集。",
    },
    menuRecolor: {
      label: "Menu Recolor",
      shortLabel: "Recolor",
      description: "Recolor menu sprites with hue bands.",
    },
    menuMaker: {
      label: "Menu Maker",
      shortLabel: "Menu Maker",
      description: "用你的模板和符号制作菜单按钮。",
    },
    fontMaker: {
      label: "Font Maker",
      shortLabel: "Font Maker",
      description: "用电脑上的任意字体制作 Geometry Dash 字体文件。",
    },
    particleEditor: {
      label: "粒子编辑器",
      shortLabel: "粒子",
      description: "制作并调整粒子特效。",
    },
    splitter: {
      label: "拆分器",
      description: "把 gamesheet 切成单独的精灵图。",
    },
    merger: {
      label: "合并器",
      description: "把精灵图重新拼成 gamesheet。",
    },
    porter: {
      label: "移植器",
      description: "生成图集的 HD、UHD 或低画质版本。",
    },
    upscaler: {
      label: "Upscaler",
      description: "让精灵图更大更清晰，或更新到最新游戏版本。",
    },
    randomizer: {
      label: "随机器",
      description: "打乱图标。保存代码即可再次得到同样的组合。",
    },
    massFx: {
      label: "Mass FX",
      description: "为资源包中的每个图标添加 Photoshop 风格的图层效果。",
    },
    audio: {
      label: "音频",
      description: "替换纹理包中的游戏音乐和音效。",
    },
    convertToNewVersion: {
      label: "转换器",
      shortLabel: "转换器",
      description: "补上缺少的精灵图，让材质包能在最新游戏里用。",
    },
    showcase: {
      label: "Showcase",
      description: "为材质包的改动生成一张整洁、可直接发布的图片。",
    },
    texturePackInstaller: {
      label: "贴图包安装器",
      shortLabel: "包安装器",
      description: "把贴图包加到 Geometry Dash。",
    },
  },
  appPages: {
    kicker: "应用",
    settingsDescription: "外观、语言、路径和更新。",
    aboutDescription: "版本、版权和链接。",
    onboardingTitle: "欢迎",
    onboardingDescription: "首次设置语言、风格和 Geometry Dash。",
  },
  dock: {
    aria: "工具",
    scrollPrevAria: "向左滚动工具",
    scrollNextAria: "向右滚动工具",
  },
  sidePanel: {
    resizeAria: "调整侧栏宽度",
    resizeValue: "宽 {{px}} 像素",
  },
  mobile: {
    cards: {
      design: {
        name: "图标与特效",
        description: "编辑图标、光晕、菜单精灵和粒子。",
      },
      sheets: {
        name: "切分与合并",
        description: "切分图集、合并精灵或移植材质包。",
      },
      packs: {
        name: "混合与安装",
        description: "混合图标，或安装材质包。",
      },
    },
    openPacks: "打开材质包",
    openGeodeFiles: "打开 Geode 文件",
    storageAccess: "存储访问权限",
    openReportAria: "打开报告",
    closeSheetAria: "关闭",
    sectionShortcutAria: "{{section}}, open first tool",
    backAria: "Back",
    showDrawerAria: "Show {{panel}}",
  },
} as const;

export default navigation;
