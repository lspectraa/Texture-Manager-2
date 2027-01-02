const errors = {
  defaults: {
    loadFailed: "バックエンドからフェーズの既定値を読み込めませんでした。",
    unexpectedLoadFailure: "既定値の読み込み中に予期しないエラーが発生しました。",
  },
  runtime: {
    folderPickerUnavailable: "フォルダー選択は Tauri ランタイムで利用できます。",
    filePickerUnavailable: "ファイル選択は Tauri ランタイムでのみ利用できます。",
    importFailed: "Could not import the selected files into the app.",
    upscalerAndroidUnavailable: "Upscaler is not available on Android.",
    geodeSpritesRuntimeRequired:
      "Geode スプライトは Tauri ランタイムでのみ利用できます。",
  },
  validation: {
    splitterPathsRequired: "スプリッターには入力と出力の両方のディレクトリが必要です。",
    porterPathsRequired: "ポーターには入力と出力の両方のディレクトリが必要です。",
    upscalerPathsRequired: "Upscaler requires both input and output directories.",
    upscalerVersionRequired:
      "Upscaler convert-to-latest requires a previous game version.",
    mergerPathsRequired: "マージャーには入力と出力の両方のディレクトリが必要です。",
    glowMakerPathsRequired: "グロウメーカーには入力と出力の両方のディレクトリが必要です。",
    convertPathsRequired: "コンバーターには入力と出力の両方のディレクトリが必要です。",
    convertVersionRequired: "コンバーターには以前のゲームバージョンが必要です。",
    randomizerPathsRequired: "ランダマイザーには入力と出力の両方のディレクトリが必要です。",
    massFxPathsRequired: "Mass FX には入力と出力の両方のディレクトリが必要です。",
    massFxNoEffect: "Mass FX を実行する前に、効果を 1 つ以上オンにするか、レイヤー効果の設定を変更してください。",
    massFxNoSpriteType: "Mass FX を実行する前に、スプライトの種類を 1 つ以上オンにしてください。",
    geodeButtonsPathsRequired:
      "Geode スプライトには入力と出力の両方のディレクトリが必要です。",
    menuRecolorPathsRequired: "Menu Recolor requires both input and output directories.",
    operationRequestMissing: "処理リクエストが作成されていません。",
  },
  operation: {
    cancelled: "処理をキャンセルしました。",
    backendExecutionFailed: "バックエンド経由での処理の実行に失敗しました。{{error}}",
  },
  geodeButtons: {
    gameFilesNotFound:
      "geode.loader のゲームファイルを解決できませんでした。TM_GEOMETRY_DASH_DIR を設定するか、Steam で Geometry Dash と Geode をインストールしてください。",
    gameFilesNotFoundMobile:
      "Could not resolve geode.loader under Android/media/com.geode.launcher/game/geode. Grant all-files access, then Re-detect.",
    resolveDefaultInputFailed: "既定の入力を解決できませんでした。",
    blankSheetNotFound:
      "geode.loader（または選択した入力ディレクトリ）で BlankSheet を自動的に見つけられませんでした。",
    autoSelectPlistFailed: "plist を自動選択できませんでした。",
    readTargetFramesFailed: "対象フレームを読み込めませんでした。",
    imageLoadFailed: "画像の読み込みに失敗しました",
  },
  packInstaller: {
    geometryDashRequired:
      "Geometry Dash のパスが見つかりません。パックをインストールする前に設定で指定してください（または Steam で GD + Geode をインストール）。",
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
    browseSpritesFailed: "このパックのスプライトを読み込めませんでした。",
    openInFailed: "「{{file}}」を「{{app}}」で開けませんでした。",
    openInChooseFailed: "このアプリは使えません。",
    saveSpriteFailed: "スプライトを保存できませんでした。",
    exportZipFailed: "パックを書き出せませんでした。",
    duplicateFailed: "パックを複製できませんでした。",
    restoreFailed: "以前のバージョンに戻せませんでした。",
    splitOutputRequired: "Choose an output folder before splitting the pack.",
    metadataInvalid: "pack.json is missing required fields (textureldr, name, id, version, author).",
    metadataNoPackJson: "This pack has no pack.json file.",
    reselectArchive:
      "展開したファイルはすでに移動されています。インストールをやり直すには、アーカイブを選び直してください。",
  },
  iconEditor: {
    decodeFrameFailed: "抽出したフレーム画像をデコードできませんでした。",
    allocateCanvasFailed: "抽出したフレーム用のキャンバスを確保できませんでした。",
    loadSheetFailed: "アイコンシートを読み込めませんでした。",
    runtimeUnavailable: "アイコンエディターは Tauri ランタイムでのみ利用できます。",
    savePlistFailed: "plist の変更を保存できませんでした。",
    renameSheetFailed: "シートのファイル名を変更できませんでした。",
    swapNamesFailed: "シート名を入れ替えられませんでした。",
    saveCopyFailed: "シートのコピーを保存できませんでした。",
    textureImportUnavailable: "テクスチャの読み込みは Tauri ランタイムでのみ利用できます。",
    inferStemFailed:
      "plist からアイコン名の基幹部分を推測できませんでした。{type}_{number}_001、{type}_{number}_2_001、{type}_{number}_3_001、{type}_{number}_glow_001、{type}_{number}_extra_001 のようなフレーム名が必要です。",
    robotExtraUnsupported: "Extra はロボットの頭部でのみサポートされます。",
    spiderExtraUnsupported: "Extra はスパイダーの胴体（パーツ 01）でのみサポートされます。",
    importTextureFailed: "テクスチャを読み込めませんでした。",
    noVisibleLayers: "書き出せる表示中のアイコンレイヤーがありません。",
    noVisibleLayersDetail: "ダウンロードする前にフレームを 1 つ以上（例: プライマリ）割り当ててください。",
    stageUnavailable: "書き出しのためにアイコンステージへアクセスできませんでした。",
    stageUnavailableDetail: "ダウンロードの準備中にステージ要素の参照が null でした。",
    noRenderedLayers: "書き出せる描画済みのアイコンレイヤーがありません。",
    noRenderedLayersDetail: "アイコン PNG の準備中にレイヤーの DOM 範囲が空でした。",
    exportPngFailed: "アイコンの PNG を書き出せませんでした。",
    cause: "原因: {{cause}}",
  },
} as const;

export default errors;
