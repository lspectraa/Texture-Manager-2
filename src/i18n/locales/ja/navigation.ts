const navigation = {
  title: "ナビゲーション",
  showPanel: "ナビゲーションを表示",
  hidePanel: "ナビゲーションを隠す",
  home: "ホーム",
  settings: "設定",
  copyrightAria: "著作権と情報",
  copyrightTitle: "© {{holder}} {{year}}",
  comingSoonTitle: "{{tool}} — 近日公開",
  homeScreen: {
    eyebrow: "テクスチャツール",
    title: "何を作業しますか？",
    splash: {
      general: [
        "何を作業しますか？",
        "ツールを選んで始めましょう。",
        "シート、アイコン、グロウ — 次はどれ？",
        "今日もパック作業。",
        "きれいなものを作りましょう。",
      ],
      morning: ["おはよう。何から始める？", "新しい一日 — どのツール？"],
      afternoon: ["午後の作業。何を作る？"],
      evening: ["夜のスタジオ。何が残ってる？", "もう1枚やってから終わる？"],
      night: ["夜更かしテクスチャ作業？", "アイコンは待ってくれる…かも。"],
      monday: ["月曜日。小さな編集から始めよう。"],
      friday: ["金曜日。週末前にパックを仕上げる？"],
      weekend: ["週末プロジェクト。", "急がなくていい。楽しいものを選んで。"],
    },
    pathLead: "ツールにカーソルを合わせるとプレビューできます。1 回クリックすると開きます。",
    wordmarkCopyright: "{{year}} {{holder}}",
    sectionIndex: "{{index}} · {{count}}",
    toolsReady: "個のツールが利用可能",
    toolsAvailableAria: "{{count}} 個のツールが利用可能",
    comingSoonCount: "+{{count}} 個が近日公開",
    cardComingSoon: "近日公開",
    aboutTitle: "このアプリについて",
    aboutSubtitle: "著作権・ライセンス・リンク",
    aboutCardLabel: "著作権と情報",
    openPacksFolder: "パックフォルダを開く",
    openGameFiles: "ゲームファイルを開く",
    openSaveFolder: "セーブフォルダを開く",
    utilitiesAria: "フォルダのショートカット",
    openPacksFolderFailed: "パックフォルダを開けませんでした。Geometry Dashはインストールされていますか？",
    openGameFilesFailed: "ゲームファイルフォルダを開けませんでした。Geometry Dashはインストールされていますか？",
    openSaveFolderFailed: "セーブフォルダを開けませんでした。",
  },
  sections: {
    design: {
      title: "デザインとエフェクト",
      subtitle: "アイコン、グロウ、ボタン、パーティクル",
    },
    sheets: {
      title: "ゲームシート",
      subtitle: "シートの分割、結合、リサイズ、シャープ化",
    },
    batch: {
      title: "パックツール",
      subtitle: "たくさんのファイルをまとめて変更",
    },
  },
  tools: {
    iconEditor: {
      label: "アイコンエディター",
      description: "アイコンのパーツ、色、位置を編集します。",
    },
    glowMaker: {
      label: "グロウメーカー",
      description: "アイコンの周りにグロウを付けます。",
    },
    geodeButtons: {
      label: "Geode スプライト",
      shortLabel: "Geode スプライト",
      description: "Geode メニュースプライトのゲームシートを作成します。",
    },
    menuRecolor: {
      label: "Menu Recolor",
      shortLabel: "Recolor",
      description: "Recolor menu sprites with hue bands.",
    },
    menuMaker: {
      label: "Menu Maker",
      shortLabel: "Menu Maker",
      description: "テンプレートとシンボルからメニューのボタンを作成します。",
    },
    fontMaker: {
      label: "Font Maker",
      shortLabel: "Font Maker",
      description: "コンピューターにあるフォントから Geometry Dash のフォントファイルを作成します。",
    },
    particleEditor: {
      label: "パーティクルエディター",
      shortLabel: "パーティクル",
      description: "パーティクルエフェクトを作って調整します。",
    },
    splitter: {
      label: "スプリッター",
      description: "ゲームシートを個別のスプライトに切り分けます。",
    },
    merger: {
      label: "マージャー",
      description: "スプライトをゲームシートにまとめ直します。",
    },
    porter: {
      label: "ポーター",
      description: "シートの HD、UHD、低画質バージョンを作ります。",
    },
    upscaler: {
      label: "Upscaler",
      description: "スプライトをより大きくはっきりさせるか、最新のゲーム向けに更新します。",
    },
    randomizer: {
      label: "ランダマイザー",
      description: "アイコンを混ぜます。コードを保存すると同じ組み合わせを再利用できます。",
    },
    massFx: {
      label: "Mass FX",
      description: "パック内のすべてのアイコンに Photoshop 風のレイヤー効果を追加します。",
    },
    audio: {
      label: "オーディオ",
      description: "パック内でゲームの音楽と効果音を差し替えます。",
    },
    convertToNewVersion: {
      label: "コンバーター",
      shortLabel: "コンバーター",
      description: "足りないスプライトを足して、パックを最新のゲームで使えるようにします。",
    },
    showcase: {
      label: "Showcase",
      description: "パックの変更内容を、公開できるきれいな 1 枚の画像にします。",
    },
    texturePackInstaller: {
      label: "テクスチャパックインストーラー",
      shortLabel: "パックインストーラー",
      description: "テクスチャパックを Geometry Dash に追加します。",
    },
  },
  appPages: {
    kicker: "アプリ",
    settingsDescription: "外観、言語、パス、アップデート。",
    aboutDescription: "バージョン、著作権、リンク。",
    onboardingTitle: "ようこそ",
    onboardingDescription: "言語、スタイル、Geometry Dash の初回設定。",
  },
  dock: {
    aria: "ツール",
    scrollPrevAria: "ツールを左にスクロール",
    scrollNextAria: "ツールを右にスクロール",
  },
  sidePanel: {
    resizeAria: "サイドパネルの幅を変更",
    resizeValue: "幅 {{px}} ピクセル",
  },
  mobile: {
    cards: {
      design: {
        name: "アイコンとエフェクト",
        description: "アイコン、グロー、メニュースプライト、パーティクルを編集します。",
      },
      sheets: {
        name: "分割と結合",
        description: "シートを分割、スプライトを結合、またはパックを移植します。",
      },
      packs: {
        name: "ミックスとインストール",
        description: "アイコンをミックスするか、テクスチャパックをインストールします。",
      },
    },
    openPacks: "パックを開く",
    openGeodeFiles: "Geode ファイルを開く",
    storageAccess: "ストレージへのアクセス",
    openReportAria: "レポートを開く",
    closeSheetAria: "閉じる",
    sectionShortcutAria: "{{section}}, open first tool",
    backAria: "Back",
    showDrawerAria: "Show {{panel}}",
  },
} as const;

export default navigation;
