import type { AppLocaleResources } from "../../types";

const settings: AppLocaleResources["settings"] = {
  title: "Cài đặt",
  description: "Đổi giao diện, tìm Geometry Dash và đặt mặc định cho công cụ.",
  statusAria: "Trạng thái cài đặt",
  themeChip: "Giao diện {{theme}}",
  concurrentChip: "{{count}} song song",
  gdChip: "GD {{status}}",
  appearance: {
    title: "Giao diện",
    subtitle: "Chọn phong cách",
  },
  theme: "Chủ đề",
  /** Home shortcut to the About page. Android still shows it in Settings. */
  aboutLink: "Giới thiệu Texture Manager 2",
  language: {
    title: "Ngôn ngữ",
    subtitle: "Ngôn ngữ dùng trong ứng dụng",
    label: "Ngôn ngữ",
    aria: "Ngôn ngữ",
  },
  background: {
    label: "Nền ứng dụng",
    aria: "Nền ứng dụng",
    random: "Ngẫu nhiên",
    defaultMeta: "Mặc định",
    opacity: "Độ mờ nền",
    noneFound: "Chưa tìm thấy nền game. Đặt thư mục Geometry Dash để tải chúng.",
    custom: {
      label: "Nền tùy chỉnh",
      aria: "Nền ứng dụng tùy chỉnh",
      add: "Thêm ảnh",
      addTitle: "Chọn ảnh nền",
      imageFilter: "Ảnh",
      empty: "Thêm ảnh của bạn. Chúng được lưu ở đây dưới dạng xám.",
      removeAria: "Xóa {{name}}",
    },
  },
  performance: {
    title: "Hiệu năng",
    subtitle: "Số sheet mà công cụ xử lý cùng lúc",
    concurrentGamesheets: "Sheet cùng lúc",
    rangeHint: "1–64",
  },
  cache: {
    title: "Bộ nhớ đệm & dữ liệu",
    subtitle: "Nơi lưu tệp game đã đệm",
    gameFilesRoot: "Thư mục tệp game",
    splitCache: "Bộ nhớ đệm tách sheet",
    openCacheFolder: "Mở thư mục bộ nhớ đệm",
    regenerateSpriteIndex: "Tạo lại chỉ mục sprite",
    regenerateSpriteIndexHint:
      "Xây lại danh sách tra cứu cho các sheet đã lập chỉ mục. Không quét toàn bộ thư mục game.",
    resetDefaults: "Đặt lại mặc định",
  },
  packBackups: {
    title: "Sao lưu pack",
    subtitle: "Bảo vệ pack trong thư viện",
    beforeChanges: "Sao lưu trước khi công cụ thay đổi pack",
    beforeChangesHint:
      "Lưu một bản sao của pack trước. “Khôi phục bản trước” trong thư viện sẽ đưa nó trở lại. Giữ 3 bản sao gần nhất của mỗi pack. Mặc định bật.",
    toolsHint:
      "“Mặc định” theo cài đặt ở trên, kể cả khi bạn đổi nó sau này. “Bật” và “Tắt” chỉ áp dụng cho công cụ đó.",
    followsSettingsHint: "“Mặc định” theo cài đặt sao lưu pack trong Cài đặt.",
    beforeTool: "Sao lưu trước khi chạy {{tool}}",
    tools: {
      convertToNewVersion: "Sao lưu trước khi Chuyển đổi",
      porterSplitter: "Sao lưu trước khi Port",
    },
    toolPage: {
      label: "Sao lưu pack trước",
      on:
        "Thư mục đầu ra nằm trong pack “{{name}}” của thư viện. Một bản sao của pack được lưu trước khi công cụ chạy. “Khôi phục bản trước” trong thư viện sẽ đưa nó trở lại.",
      off:
        "Thư mục đầu ra nằm trong pack “{{name}}” của thư viện. Không có bản sao nào được lưu, nên không thể hoàn tác thay đổi của công cụ.",
      notNeeded:
        "Thư mục đầu ra nằm trong pack “{{name}}” của thư viện. Công cụ này ghi vào thư mục mới và giữ nguyên các tệp của pack, nên không tạo bản sao lưu.",
    },
    modes: {
      defaultOn: "Mặc định (bật)",
      defaultOff: "Mặc định (tắt)",
      on: "Bật",
      off: "Tắt",
    },
  },
  geometryDash: {
    title: "Geometry Dash",
    subtitle: "Thư mục Geometry Dash dùng cho tệp game và Geode",
    subtitleMobile: "Thư mục media Geode dùng cho pack và Sprite Geode",
    notFound: "Không tìm thấy",
    manualOverride: "Ghi đè thủ công",
    autoDetected: "Tự phát hiện",
    overrideActive: "Đang ghi đè",
    detectedPathAvailable: "Có đường dẫn đã phát hiện",
    noAutoDetect: "Không có kết quả tự phát hiện",
    installLocation: "Vị trí cài đặt",
    browseHint:
      "Duyệt tới thư mục Geometry Dash, hoặc cài qua Steam rồi phát hiện lại.",
    androidHint:
      "Geode nằm trên bộ nhớ trong tại Android/media/com.geode.launcher/game/geode. Cấp quyền truy cập tất cả tệp trong Quyền ứng dụng đặc biệt, rồi Phát hiện lại.",
    grantAllFilesAccess: "Cấp quyền truy cập tất cả tệp",
    applyPath: "Áp dụng đường dẫn",
    clearOverride: "Xóa ghi đè",
    redetect: "Phát hiện lại",
  },
  updates: {
    title: "Cập nhật",
    subtitle: "Xem có phiên bản mới hơn không",
    checkForUpdates: "Kiểm tra cập nhật",
    checking: "Đang kiểm tra…",
    upToDate: "Bạn đang dùng phiên bản mới nhất (v{{version}}).",
    available: "Có phiên bản {{version}} (bạn đang dùng v{{current}}).",
    unsupported: "Kiểm tra cập nhật cần ứng dụng đã cài.",
    checkFailed: "Không kiểm tra được cập nhật. {{error}}",
    installBlocked: "Hãy hoàn tất thao tác hiện tại trước khi cài cập nhật.",
    androidUnavailable: "Trên Android, cập nhật được cài từ cửa hàng hoặc APK mới.",
    androidInstallHint:
      "Android sẽ hỏi quyền cài cập nhật từ ứng dụng này nếu chưa được cho phép.",
    installPermissionRequired:
      "Cho phép cài từ Texture Manager 2 trong cài đặt hệ thống, rồi thử lại.",
    integrityFailed: "Bản cập nhật đã tải không vượt qua kiểm tra toàn vẹn.",
    installing: "Đang tải và cài…",
    downloading: "Đang tải cập nhật… {{percent}}%",
    installAndRestart: "Cài và khởi động lại",
    installApk: "Tải và cài",
    availableTitle: "Có bản cập nhật",
    availableMeta: "Cài và khởi động lại để áp dụng phiên bản này.",
    availableMetaAndroid: "Tải APK, rồi xác nhận lời nhắc cài của hệ thống.",
    waitForOperation: "Hãy hoàn tất thao tác hiện tại trước khi cài.",
    later: "Để sau",
    dismiss: "Ẩn cập nhật",
  },
  saveFailed: "Không lưu được tùy chọn ngôn ngữ. {{error}}",
};

export default settings;
