const navigation = {
  title: "탐색",
  showPanel: "탐색 표시",
  hidePanel: "탐색 숨기기",
  home: "홈",
  settings: "설정",
  copyrightAria: "저작권 및 정보",
  copyrightTitle: "© {{holder}} {{year}}",
  comingSoonTitle: "{{tool}} — 곧 제공",
  homeScreen: {
    eyebrow: "텍스처 도구",
    title: "무엇을 작업할까요?",
    splash: {
      general: [
        "무엇을 작업할까요?",
        "도구를 고르고 바로 시작하세요.",
        "시트, 아이콘, 글로우 — 다음은?",
        "또 하나의 팩, 또 하루.",
        "예쁜 걸 만들어 봅시다.",
      ],
      morning: ["좋은 아침. 뭐부터 할까요?", "새 시작 — 어떤 도구?"],
      afternoon: ["오후 작업. 뭘 만들까요?"],
      evening: ["저녁 스튜디오. 목록에 뭐가 있죠?", "끝내기 전에 시트 하나 더?"],
      night: ["밤샘 텍스처 작업?", "아이콘은 기다려 줄지도… 아닐지도."],
      monday: ["월요일. 작은 수정부터 시작하세요."],
      friday: ["금요일. 주말 전에 팩 하나 끝낼까요?"],
      weekend: ["주말 프로젝트.", "서두르지 마세요. 재미있는 걸 고르세요."],
    },
    pathLead: "도구에 마우스를 올리면 미리 볼 수 있습니다. 한 번 클릭하면 열립니다.",
    wordmarkCopyright: "{{year}} {{holder}}",
    sectionIndex: "{{index}} · {{count}}",
    toolsReady: "개 도구 준비됨",
    toolsAvailableAria: "{{count}}개의 도구 사용 가능",
    comingSoonCount: "+{{count}}개 곧 제공",
    cardComingSoon: "곧 제공",
    aboutTitle: "정보",
    aboutSubtitle: "저작권, 라이선스 및 링크",
    aboutCardLabel: "저작권 및 정보",
    openPacksFolder: "팩 폴더 열기",
    openGameFiles: "게임 파일 열기",
    openSaveFolder: "세이브 폴더 열기",
    utilitiesAria: "폴더 바로가기",
    openPacksFolderFailed: "팩 폴더를 열 수 없습니다. Geometry Dash가 설치되어 있나요?",
    openGameFilesFailed: "게임 파일 폴더를 열 수 없습니다. Geometry Dash가 설치되어 있나요?",
    openSaveFolderFailed: "세이브 폴더를 열 수 없습니다.",
  },
  sections: {
    design: {
      title: "디자인 및 효과",
      subtitle: "아이콘, 글로우, 버튼, 파티클",
    },
    sheets: {
      title: "게임시트",
      subtitle: "시트를 나누고, 합치고, 크기와 선명도를 맞춥니다",
    },
    batch: {
      title: "팩 도구",
      subtitle: "여러 파일을 한 번에 바꿉니다",
    },
  },
  tools: {
    iconEditor: {
      label: "아이콘 편집기",
      description: "아이콘의 부분, 색, 위치를 편집합니다.",
    },
    glowMaker: {
      label: "글로우 메이커",
      description: "아이콘 주위에 글로우를 넣습니다.",
    },
    geodeButtons: {
      label: "Geode 스프라이트",
      shortLabel: "Geode 스프라이트",
      description: "Geode 메뉴 스프라이트 게임시트를 만듭니다.",
    },
    menuRecolor: {
      label: "Menu Recolor",
      shortLabel: "Recolor",
      description: "Recolor menu sprites with hue bands.",
    },
    menuMaker: {
      label: "Menu Maker",
      shortLabel: "Menu Maker",
      description: "템플릿과 심볼로 메뉴 버튼을 만듭니다.",
    },
    fontMaker: {
      label: "Font Maker",
      shortLabel: "Font Maker",
      description: "컴퓨터에 있는 글꼴로 Geometry Dash 글꼴 파일을 만듭니다.",
    },
    particleEditor: {
      label: "파티클 편집기",
      shortLabel: "파티클",
      description: "파티클 효과를 만들고 다듬습니다.",
    },
    splitter: {
      label: "분할기",
      description: "게임시트를 개별 스프라이트로 자릅니다.",
    },
    merger: {
      label: "병합기",
      description: "스프라이트를 다시 게임시트로 합칩니다.",
    },
    porter: {
      label: "포터",
      description: "시트의 HD, UHD 또는 저화질 버전을 만듭니다.",
    },
    upscaler: {
      label: "Upscaler",
      description: "스프라이트를 더 크고 선명하게 만들거나 최신 게임에 맞게 업데이트합니다.",
    },
    randomizer: {
      label: "랜덤라이저",
      description: "아이콘을 섞습니다. 코드를 저장하면 같은 조합을 다시 쓸 수 있습니다.",
    },
    massFx: {
      label: "Mass FX",
      description: "팩의 모든 아이콘에 Photoshop 방식의 레이어 효과를 추가합니다.",
    },
    audio: {
      label: "오디오",
      description: "팩에서 게임의 음악과 효과음을 바꿉니다.",
    },
    convertToNewVersion: {
      label: "변환기",
      shortLabel: "변환기",
      description: "빠진 스프라이트를 넣어 팩이 최신 게임에서 작동하게 합니다.",
    },
    showcase: {
      label: "Showcase",
      description: "팩이 바꾼 내용을 바로 공개할 수 있는 깔끔한 그림으로 만듭니다.",
    },
    texturePackInstaller: {
      label: "텍스처 팩 설치기",
      shortLabel: "팩 설치기",
      description: "텍스처 팩을 Geometry Dash에 추가합니다.",
    },
  },
  appPages: {
    kicker: "앱",
    settingsDescription: "모양, 언어, 경로 및 업데이트.",
    aboutDescription: "버전, 저작권 및 링크.",
    onboardingTitle: "환영합니다",
    onboardingDescription: "언어, 스타일, Geometry Dash 초기 설정.",
  },
  dock: {
    aria: "도구",
    scrollPrevAria: "도구 왼쪽으로 스크롤",
    scrollNextAria: "도구 오른쪽으로 스크롤",
  },
  sidePanel: {
    resizeAria: "옆 패널 너비 조절",
    resizeValue: "너비 {{px}}픽셀",
  },
  mobile: {
    cards: {
      design: {
        name: "아이콘 및 효과",
        description: "아이콘, 글로우, 메뉴 스프라이트, 파티클을 편집합니다.",
      },
      sheets: {
        name: "자르기 및 합치기",
        description: "시트를 자르거나 스프라이트를 합치거나 팩을 포팅합니다.",
      },
      packs: {
        name: "섞기 및 설치",
        description: "아이콘을 섞거나 텍스처 팩을 설치합니다.",
      },
    },
    openPacks: "팩 열기",
    openGeodeFiles: "Geode 파일 열기",
    storageAccess: "저장소 접근",
    openReportAria: "보고서 열기",
    closeSheetAria: "닫기",
    sectionShortcutAria: "{{section}}, open first tool",
    backAria: "Back",
    showDrawerAria: "Show {{panel}}",
  },
} as const;

export default navigation;
