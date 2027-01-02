import type { AppLocaleResources } from "../../types";

const navigation: AppLocaleResources["navigation"] = {
  title: "Điều hướng",
  showPanel: "Hiện điều hướng",
  hidePanel: "Ẩn điều hướng",
  home: "Trang chủ",
  settings: "Cài đặt",
  copyrightAria: "Bản quyền và giới thiệu",
  copyrightTitle: "© {{holder}} {{year}}",
  comingSoonTitle: "{{tool}} — sắp ra mắt",
  homeScreen: {
    eyebrow: "Công cụ texture",
    title: "Bạn muốn làm gì?",
    splash: {
      general: [
        "Bạn muốn làm gì?",
        "Chọn một công cụ và bắt đầu.",
        "Sheet, icon, glow — tiếp theo là gì?",
        "Pack khác, ngày khác.",
        "Làm cho mọi thứ trông đẹp hơn nào.",
        "Sẵn sàng rồi — chọn một công cụ.",
        "Icon, hạt, hay cả gamesheet?",
        "Sửa nhẹ hay cả pack?",
        "Phòng lab texture đã mở.",
        "Hôm nay mình đánh bóng gì?",
        "Tách, gộp, glow — tùy bạn.",
        "Đến lúc đụng vào vài pixel.",
      ],
      morning: [
        "Chào buổi sáng. Làm gì trước?",
        "Khởi đầu mới — công cụ nào?",
        "Cà phê sẵn rồi. Mình sửa gì?",
        "Buổi sáng chỉnh một pack?",
      ],
      afternoon: [
        "Phiên buổi chiều. Mình làm gì?",
        "Giữa ngày — công cụ nào?",
        "Sửa nhanh hay làm sâu?",
      ],
      evening: [
        "Buổi tối trong studio. Danh sách có gì?",
        "Thêm một sheet nữa trước khi xong?",
        "Thư giãn với một việc texture nhỏ?",
        "Giờ vàng để chỉnh glow.",
      ],
      night: [
        "Chạy texture khuya?",
        "Icon có thể đợi… hoặc không.",
        "Giờ yên tĩnh, hạt thì ồn ào.",
        "Xuất thêm lần nữa trước khi ngủ?",
      ],
      monday: [
        "Thứ Hai. Khởi động nhẹ với một chỉnh nhỏ.",
        "Tuần mới — bắt đầu với một sprite?",
      ],
      friday: [
        "Thứ Sáu. Xong một pack trước cuối tuần?",
        "Nước rút — xuất sheet đó?",
      ],
      weekend: [
        "Cuối tuần làm project.",
        "Không vội — chọn thứ vui vẻ.",
        "Năng lượng side project — hôm nay làm gì?",
        "Phẫu thuật sheet thứ Bảy?",
      ],
    },
    pathLead: "Rê chuột lên một công cụ để xem trước. Nhấp một lần để vào.",
    wordmarkCopyright: "{{year}} {{holder}}",
    sectionIndex: "{{index}} · {{count}}",
    toolsReady: "công cụ sẵn sàng",
    toolsAvailableAria: "{{count}} công cụ có sẵn",
    comingSoonCount: "+{{count}} sắp ra mắt",
    cardComingSoon: "Sắp ra mắt",
    aboutTitle: "Giới thiệu",
    aboutSubtitle: "Bản quyền, giấy phép và liên kết",
    aboutCardLabel: "Bản quyền & giới thiệu",
    openPacksFolder: "Mở thư mục packs",
    openGameFiles: "Mở tệp game",
    openSaveFolder: "Mở thư mục save",
    utilitiesAria: "Phím tắt thư mục nhanh",
    openPacksFolderFailed: "Không mở được thư mục packs. Geometry Dash đã được cài chưa?",
    openGameFilesFailed: "Không mở được thư mục game. Geometry Dash đã được cài chưa?",
    openSaveFolderFailed: "Không mở được thư mục save.",
  },
  sections: {
    design: {
      title: "Thiết kế & hiệu ứng",
      subtitle: "Icon, glow, nút và hạt",
    },
    sheets: {
      title: "Gamesheet",
      subtitle: "Tách, gộp, đổi kích thước và làm nét sheet",
    },
    batch: {
      title: "Công cụ pack",
      subtitle: "Thay đổi nhiều tệp cùng lúc",
    },
  },
  tools: {
    iconEditor: {
      label: "Chỉnh sửa icon",
      description: "Chỉnh sửa bộ phận, màu sắc và vị trí của icon.",
    },
    glowMaker: {
      label: "Tạo glow",
      description: "Thêm glow quanh icon của bạn.",
    },
    geodeButtons: {
      label: "Sprite Geode",
      shortLabel: "Sprite Geode",
      description: "Tạo gamesheet sprite menu Geode.",
    },
    menuRecolor: {
      label: "Menu Recolor",
      shortLabel: "Recolor",
      description: "Recolor menu sprites with hue bands.",
    },
    menuMaker: {
      label: "Menu Maker",
      shortLabel: "Menu Maker",
      description: "Tạo nút menu từ mẫu và ký hiệu của bạn.",
    },
    fontMaker: {
      label: "Font Maker",
      shortLabel: "Font Maker",
      description: "Tạo tệp phông chữ Geometry Dash từ bất kỳ phông chữ nào trên máy tính của bạn.",
    },
    particleEditor: {
      label: "Chỉnh sửa hạt",
      shortLabel: "Hạt",
      description: "Tạo và tinh chỉnh hiệu ứng hạt.",
    },
    splitter: {
      label: "Tách sheet",
      description: "Cắt gamesheet thành từng sprite.",
    },
    merger: {
      label: "Gộp sheet",
      description: "Ghép sprite lại thành gamesheet.",
    },
    porter: {
      label: "Chuyển độ họa",
      description: "Tạo bản HD, UHD hoặc chất lượng thấp của một sheet.",
    },
    upscaler: {
      label: "Phóng nét",
      description: "Làm sprite sắc nét và lớn hơn, hoặc cập nhật chúng cho game mới nhất.",
    },
    randomizer: {
      label: "Xáo trộn",
      description: "Xáo icon. Lưu mã để dùng lại cùng một mix.",
    },
    massFx: {
      label: "Mass FX",
      description: "Thêm hiệu ứng lớp kiểu Photoshop cho mọi icon trong gói.",
    },
    audio: {
      label: "Âm thanh",
      description: "Thay nhạc và âm thanh của trò chơi trong pack.",
    },
    convertToNewVersion: {
      label: "Bộ chuyển đổi",
      shortLabel: "Bộ chuyển đổi",
      description: "Thêm sprite còn thiếu để pack chạy trên game mới nhất.",
    },
    showcase: {
      label: "Showcase",
      description: "Tạo một ảnh gọn đẹp về những gì pack thay đổi, sẵn sàng để đăng.",
    },
    texturePackInstaller: {
      label: "Cài texture pack",
      shortLabel: "Cài pack",
      description: "Thêm texture pack vào Geometry Dash.",
    },
  },
  appPages: {
    kicker: "Ứng dụng",
    settingsDescription: "Giao diện, ngôn ngữ, đường dẫn và cập nhật.",
    aboutDescription: "Phiên bản, bản quyền và liên kết.",
    onboardingTitle: "Chào mừng",
    onboardingDescription: "Thiết lập lần đầu cho ngôn ngữ, phong cách và Geometry Dash.",
  },
  dock: {
    aria: "Công cụ",
    scrollPrevAria: "Cuộn công cụ sang trái",
    scrollNextAria: "Cuộn công cụ sang phải",
  },
  sidePanel: {
    resizeAria: "Đổi chiều rộng bảng bên",
    resizeValue: "Rộng {{px}} pixel",
  },
  mobile: {
    cards: {
      design: {
        name: "Biểu tượng & hiệu ứng",
        description: "Chỉnh sửa biểu tượng, phát sáng, sprite menu và hạt.",
      },
      sheets: {
        name: "Cắt & ghép",
        description: "Cắt một sheet, ghép sprite hoặc chuyển đổi pack.",
      },
      packs: {
        name: "Trộn & cài đặt",
        description: "Trộn biểu tượng hoặc cài đặt gói texture.",
      },
    },
    openPacks: "Mở pack",
    openGeodeFiles: "Mở tệp Geode",
    storageAccess: "Quyền truy cập bộ nhớ",
    openReportAria: "Mở báo cáo",
    closeSheetAria: "Đóng",
    sectionShortcutAria: "{{section}}, mở công cụ đầu tiên",
    backAria: "Quay lại",
    showDrawerAria: "{{panel}}: hiện",
  },
};

export default navigation;
