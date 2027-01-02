const settings = {
  title: "설정",
  description: "앱 모양을 바꾸고, Geometry Dash를 찾고, 도구 기본값을 정합니다.",
  statusAria: "설정 상태",
  themeChip: "{{theme}} 테마",
  concurrentChip: "동시 {{count}}개",
  gdChip: "GD {{status}}",
  appearance: {
    title: "모양",
    subtitle: "원하는 스타일을 선택하세요",
  },
  theme: "테마",
  /** Home shortcut to the About page. Android still shows it in Settings. */
  aboutLink: "Texture Manager 2 정보",
  language: {
    title: "언어",
    subtitle: "앱 전체에서 사용할 언어를 선택하세요",
    label: "언어",
    aria: "언어",
  },
  background: {
    label: "앱 배경",
    aria: "앱 배경",
    random: "무작위",
    defaultMeta: "기본값",
    opacity: "배경 불투명도",
    noneFound:
      "Geometry Dash의 game_bg_* 이미지를 아직 찾지 못했습니다 — 올바른 GD 설치 경로를 지정하세요.",
    custom: {
      label: "사용자 지정 배경",
      aria: "사용자 지정 앱 배경",
      add: "이미지 추가",
      addTitle: "배경 이미지 선택",
      imageFilter: "이미지",
      empty:
        "직접 이미지를 추가하세요 — 흑백으로 변환되어 로컬에 캐시됩니다.",
      removeAria: "{{name}} 제거",
    },
  },
  performance: {
    title: "성능",
    subtitle: "도구의 기본 시트 동시 처리 수",
    concurrentGamesheets: "기본 동시 게임시트 수",
    rangeHint: "1–64",
  },
  cache: {
    title: "캐시 및 데이터",
    subtitle: "로컬 게임 파일 루트와 분할 캐시",
    gameFilesRoot: "게임 파일 루트",
    splitCache: "분할 캐시",
    openCacheFolder: "캐시 폴더 열기",
    regenerateSpriteIndex: "스프라이트 인덱스 재생성",
    regenerateSpriteIndexHint:
      "sprite-index.json에 이미 있는 시트만 다시 빌드합니다(Resources 전체 검색 없음).",
    resetDefaults: "기본값으로 초기화",
  },
  packBackups: {
    title: "팩 백업",
    subtitle: "라이브러리의 팩 보호",
    beforeChanges: "도구가 팩을 바꾸기 전에 백업",
    beforeChangesHint:
      "먼저 팩의 복사본을 저장합니다. 라이브러리의 “이전 버전 복원”으로 되돌릴 수 있습니다. 팩마다 최근 복사본 3개를 보관합니다. 기본값은 켜짐입니다.",
    toolsHint:
      "“기본값”은 위 설정을 따르며, 나중에 바꿔도 그대로 따릅니다. “켜기”와 “끄기”는 해당 도구에만 적용됩니다.",
    followsSettingsHint: "“기본값”은 설정의 팩 백업 옵션을 따릅니다.",
    beforeTool: "{{tool}} 실행 전에 백업",
    tools: {
      convertToNewVersion: "변환 전에 백업",
      porterSplitter: "포팅 전에 백업",
    },
    toolPage: {
      label: "먼저 팩 백업",
      on:
        "출력 폴더가 라이브러리 팩 “{{name}}” 안에 있습니다. 도구를 실행하기 전에 팩의 복사본을 저장합니다. 라이브러리의 “이전 버전 복원”으로 되돌릴 수 있습니다.",
      off: "출력 폴더가 라이브러리 팩 “{{name}}” 안에 있습니다. 복사본을 저장하지 않으므로 도구가 바꾼 내용은 되돌릴 수 없습니다.",
      notNeeded: "출력 폴더가 라이브러리 팩 “{{name}}” 안에 있습니다. 이 도구는 새 폴더에 쓰고 팩의 파일은 그대로 두므로 백업을 만들지 않습니다.",
    },
    modes: {
      defaultOn: "기본값(켜짐)",
      defaultOff: "기본값(꺼짐)",
      on: "켜기",
      off: "끄기",
    },
  },
  geometryDash: {
    title: "Geometry Dash",
    subtitle: "기본 Resources와 Geode 경로에 사용되는 Steam 설치",
    subtitleMobile: "팩과 Geode 스프라이트에 사용되는 Geode media 폴더",
    notFound: "찾을 수 없음",
    manualOverride: "수동 지정",
    autoDetected: "자동 감지됨",
    overrideActive: "수동 지정 사용 중",
    detectedPathAvailable: "감지된 경로 있음",
    noAutoDetect: "자동 감지 결과 없음",
    installLocation: "설치 위치",
    browseHint: "Geometry Dash 폴더를 찾아보거나, Steam으로 설치한 뒤 다시 감지하세요.",
    androidHint:
      "Looks for Geode at Android/media/com.geode.launcher/game/geode. Grant all-files access if detection fails, then tap Re-detect.",
    grantAllFilesAccess: "Grant all-files access",
    applyPath: "경로 적용",
    clearOverride: "수동 지정 해제",
    redetect: "다시 감지",
  },
  updates: {
    title: "업데이트",
    subtitle: "GitHub Releases에서 새로운 Texture Manager 2 빌드를 확인합니다",
    checkForUpdates: "업데이트 확인",
    checking: "확인 중…",
    upToDate: "이미 최신 버전입니다(v{{version}}).",
    available: "버전 {{version}}이(가) 있습니다(현재 v{{current}}).",
    unsupported: "업데이트 확인은 설치된 데스크톱 앱에서만 가능합니다.",
    checkFailed: "업데이트를 확인하지 못했습니다. {{error}}",
    installBlocked: "업데이트를 설치하기 전에 현재 작업을 끝내세요.",
    androidUnavailable: "Updates are installed from the store or a new APK on Android.",
    androidInstallHint:
      "Android will ask permission to install updates from this app if not already allowed.",
    installPermissionRequired:
      "Allow installs from Texture Manager 2 in system settings, then try again.",
    integrityFailed: "The downloaded update failed integrity verification.",
    installing: "다운로드 후 설치 중…",
    downloading: "업데이트 다운로드 중… {{percent}}%",
    installAndRestart: "설치 후 다시 시작",
    installApk: "Download and install",
    availableTitle: "업데이트 사용 가능",
    availableMeta: "설치 후 다시 시작하면 v{{current}}에서 v{{version}}(으)로 업데이트됩니다.",
    availableMetaAndroid:
      "Download the APK, then confirm the system install prompt.",
    waitForOperation: "설치하기 전에 현재 작업을 끝내세요.",
    later: "나중에",
    dismiss: "업데이트 알림 닫기",
  },
  saveFailed: "언어 설정을 저장하지 못했습니다. {{error}}",
} as const;

export default settings;
