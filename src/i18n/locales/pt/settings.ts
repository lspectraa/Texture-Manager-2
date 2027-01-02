const settings = {
  title: "Configurações",
  description: "Mude a aparência do app, encontre o Geometry Dash e defina os padrões das ferramentas.",
  statusAria: "Status das configurações",
  themeChip: "Tema {{theme}}",
  concurrentChip: "{{count}} simultâneos",
  gdChip: "GD {{status}}",
  appearance: {
    title: "Aparência",
    subtitle: "Escolha um visual",
  },
  theme: "Tema",
  /** Home shortcut to the About page. Android still shows it in Settings. */
  aboutLink: "Sobre o Texture Manager 2",
  language: {
    title: "Idioma",
    subtitle: "Escolha o idioma usado em todo o aplicativo",
    label: "Idioma",
    aria: "Idioma",
  },
  background: {
    label: "Plano de fundo do app",
    aria: "Plano de fundo do app",
    random: "Aleatório",
    defaultMeta: "Padrão",
    opacity: "Opacidade do plano de fundo",
    noneFound:
      "Nenhuma imagem game_bg_* do Geometry Dash encontrada — defina um caminho de instalação válido para localizá-las.",
    custom: {
      label: "Planos de fundo personalizados",
      aria: "Planos de fundo personalizados do app",
      add: "Adicionar imagem",
      addTitle: "Escolher uma imagem de fundo",
      imageFilter: "Imagens",
      empty:
        "Adicione suas próprias imagens — elas são convertidas para escala de cinza e armazenadas em cache localmente.",
      removeAria: "Remover {{name}}",
    },
  },
  performance: {
    title: "Desempenho",
    subtitle: "Concorrência padrão de sheets nas ferramentas",
    concurrentGamesheets: "Gamesheets simultâneos padrão",
    rangeHint: "1–64",
  },
  cache: {
    title: "Cache e dados",
    subtitle: "Raiz local dos arquivos do jogo e cache de divisão",
    gameFilesRoot: "Raiz dos arquivos do jogo",
    splitCache: "Cache de divisão",
    openCacheFolder: "Abrir pasta de cache",
    regenerateSpriteIndex: "Regenerar índice de sprites",
    regenerateSpriteIndexHint:
      "Reconstrói apenas as folhas já listadas em sprite-index.json (não varre todo o Resources).",
    resetDefaults: "Restaurar padrões",
  },
  packBackups: {
    title: "Backups de packs",
    subtitle: "Proteja os packs da sua biblioteca",
    beforeChanges: "Backup antes de uma ferramenta alterar um pack",
    beforeChangesHint:
      "Salva antes uma cópia do pack. “Restaurar versão anterior” na biblioteca a traz de volta. As 3 últimas cópias de cada pack são mantidas. Ativado por padrão.",
    toolsHint:
      "“Padrão” segue a opção acima, mesmo que você a mude depois. “Sim” e “Não” valem só para essa ferramenta.",
    followsSettingsHint: "“Padrão” segue a opção de backups de packs nas Configurações.",
    beforeTool: "Backup antes de executar {{tool}}",
    tools: {
      convertToNewVersion: "Backup antes de Converter",
      porterSplitter: "Backup antes de Port",
    },
    toolPage: {
      label: "Fazer backup do pack antes",
      on:
        "A pasta de saída está no pack “{{name}}” da biblioteca. Uma cópia do pack é salva antes de a ferramenta ser executada. “Restaurar versão anterior” na biblioteca a traz de volta.",
      off:
        "A pasta de saída está no pack “{{name}}” da biblioteca. Nenhuma cópia é salva, então não dá para desfazer o que a ferramenta alterar.",
      notNeeded:
        "A pasta de saída está no pack “{{name}}” da biblioteca. Esta ferramenta grava em uma pasta nova e não altera os arquivos do pack, então nenhum backup é feito.",
    },
    modes: {
      defaultOn: "Padrão (sim)",
      defaultOff: "Padrão (não)",
      on: "Sim",
      off: "Não",
    },
  },
  geometryDash: {
    title: "Geometry Dash",
    subtitle: "Instalação do Steam usada para os Resources originais e caminhos do Geode",
    subtitleMobile: "Pasta media do Geode usada para packs e Sprites Geode",
    notFound: "Não encontrado",
    manualOverride: "Substituição manual",
    autoDetected: "Detectado automaticamente",
    overrideActive: "Substituição ativa",
    detectedPathAvailable: "Caminho detectado disponível",
    noAutoDetect: "Sem resultado de detecção automática",
    installLocation: "Local da instalação",
    browseHint:
      "Navegue até a pasta do Geometry Dash ou instale pela Steam e detecte novamente.",
    androidHint:
      "Looks for Geode at Android/media/com.geode.launcher/game/geode. Grant all-files access if detection fails, then tap Re-detect.",
    grantAllFilesAccess: "Grant all-files access",
    applyPath: "Aplicar caminho",
    clearOverride: "Limpar substituição",
    redetect: "Detectar novamente",
  },
  updates: {
    title: "Atualizações",
    subtitle: "Procurar uma versão mais nova do Texture Manager 2 no GitHub Releases",
    checkForUpdates: "Procurar atualizações",
    checking: "Verificando…",
    upToDate: "Você está na versão mais recente (v{{version}}).",
    available: "A versão {{version}} está disponível (você tem a v{{current}}).",
    unsupported: "A verificação de atualizações exige o aplicativo de desktop instalado.",
    checkFailed: "Não foi possível procurar atualizações. {{error}}",
    installBlocked: "Conclua a operação atual antes de instalar uma atualização.",
    androidUnavailable: "Updates are installed from the store or a new APK on Android.",
    androidInstallHint:
      "Android will ask permission to install updates from this app if not already allowed.",
    installPermissionRequired:
      "Allow installs from Texture Manager 2 in system settings, then try again.",
    integrityFailed: "The downloaded update failed integrity verification.",
    installing: "Baixando e instalando…",
    downloading: "Baixando atualização… {{percent}}%",
    installAndRestart: "Instalar e reiniciar",
    installApk: "Download and install",
    availableTitle: "Atualização disponível",
    availableMeta: "Instale e reinicie para ir da v{{current}} para a v{{version}}.",
    availableMetaAndroid:
      "Download the APK, then confirm the system install prompt.",
    waitForOperation: "Conclua a operação atual antes de instalar.",
    later: "Depois",
    dismiss: "Dispensar atualização",
  },
  saveFailed: "Não foi possível salvar a preferência de idioma. {{error}}",
} as const;

export default settings;
