const errors = {
  defaults: {
    loadFailed: "无法从后端加载阶段默认值。",
    unexpectedLoadFailure: "加载默认值时出现意外错误。",
  },
  runtime: {
    folderPickerUnavailable: "文件夹选择器在 Tauri 运行时中可用。",
    filePickerUnavailable: "文件选择器仅在 Tauri 运行时中可用。",
    importFailed: "Could not import the selected files into the app.",
    upscalerAndroidUnavailable: "Upscaler is not available on Android.",
    geodeSpritesRuntimeRequired:
      "Geode 精灵图仅在 Tauri 运行时中可用。",
  },
  validation: {
    splitterPathsRequired: "拆分器需要同时指定输入和输出目录。",
    porterPathsRequired: "移植器需要同时指定输入和输出目录。",
    upscalerPathsRequired: "Upscaler requires both input and output directories.",
    upscalerVersionRequired:
      "Upscaler convert-to-latest requires a previous game version.",
    mergerPathsRequired: "合并器需要同时指定输入和输出目录。",
    glowMakerPathsRequired: "光晕生成器需要同时指定输入和输出目录。",
    convertPathsRequired: "转换器需要同时指定输入和输出目录。",
    convertVersionRequired: "转换器需要指定此前的游戏版本。",
    randomizerPathsRequired: "随机器需要同时指定输入和输出目录。",
    massFxPathsRequired: "Mass FX 需要同时指定输入和输出目录。",
    massFxNoEffect: "运行 Mass FX 之前，请至少开启一个效果或更改混合选项。",
    massFxNoSpriteType: "运行 Mass FX 之前，请至少开启一种精灵图类型。",
    geodeButtonsPathsRequired: "Geode 精灵图需要同时指定输入和输出目录。",
    menuRecolorPathsRequired: "Menu Recolor requires both input and output directories.",
    operationRequestMissing: "没有构建任何操作请求。",
  },
  operation: {
    cancelled: "操作已取消。",
    backendExecutionFailed: "通过后端执行操作失败。{{error}}",
  },
  geodeButtons: {
    gameFilesNotFound:
      "无法定位 geode.loader 的游戏文件。请设置 TM_GEOMETRY_DASH_DIR，或通过 Steam 安装 Geometry Dash 与 Geode。",
    gameFilesNotFoundMobile:
      "Could not resolve geode.loader under Android/media/com.geode.launcher/game/geode. Grant all-files access, then Re-detect.",
    resolveDefaultInputFailed: "无法解析默认输入。",
    blankSheetNotFound:
      "无法在 geode.loader（或所选输入目录）中自动找到 BlankSheet。",
    autoSelectPlistFailed: "无法自动选择 plist。",
    readTargetFramesFailed: "无法读取目标帧。",
    imageLoadFailed: "图片加载失败",
  },
  packInstaller: {
    geometryDashRequired:
      "未找到 Geometry Dash 路径。请先在设置中指定（或通过 Steam 安装 GD + Geode）再安装材质包。",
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
    browseSpritesFailed: "无法读取此纹理包中的精灵图。",
    exportZipFailed: "无法导出纹理包。",
    duplicateFailed: "无法复制纹理包。",
    restoreFailed: "无法恢复上一版本。",
    splitOutputRequired: "Choose an output folder before splitting the pack.",
    metadataInvalid: "pack.json is missing required fields (textureldr, name, id, version, author).",
    metadataNoPackJson: "This pack has no pack.json file.",
    reselectArchive: "解压出的文件已经被移走。请重新选择压缩包，再试一次安装。",
  },
  iconEditor: {
    decodeFrameFailed: "无法解码提取出的帧图像。",
    allocateCanvasFailed: "无法为提取出的帧分配画布。",
    loadSheetFailed: "无法加载图标 sheet。",
    runtimeUnavailable: "图标编辑器仅在 Tauri 运行时中可用。",
    savePlistFailed: "无法保存 plist 更改。",
    renameSheetFailed: "无法重命名 sheet 文件。",
    swapNamesFailed: "无法交换 sheet 名称。",
    saveCopyFailed: "无法保存 sheet 副本。",
    textureImportUnavailable: "贴图导入仅在 Tauri 运行时中可用。",
    inferStemFailed:
      "无法从 plist 推断图标名称前缀。期望的帧名格式为 {type}_{number}_001、{type}_{number}_2_001、{type}_{number}_3_001、{type}_{number}_glow_001 或 {type}_{number}_extra_001。",
    robotExtraUnsupported: "Extra 仅支持机器人头部。",
    spiderExtraUnsupported: "Extra 仅支持蜘蛛身体（部件 01）。",
    importTextureFailed: "无法导入贴图。",
    noVisibleLayers: "没有可导出的可见图标图层。",
    noVisibleLayersDetail: "下载前请至少指定一个帧（例如主色层）。",
    stageUnavailable: "导出时无法访问图标画布区域。",
    stageUnavailableDetail: "准备下载时画布元素引用为空。",
    noRenderedLayers: "没有可导出的已渲染图标图层。",
    noRenderedLayersDetail: "准备图标 PNG 时图层的 DOM 边界为空。",
    exportPngFailed: "无法导出图标 PNG。",
    cause: "原因：{{cause}}",
  },
} as const;

export default errors;
