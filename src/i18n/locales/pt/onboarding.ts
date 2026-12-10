const onboarding = {
  steps: {
    language: "Escolha seu idioma",
    theme: "Escolha seu estilo",
    geometryDash: "Confirme o Geometry Dash",
    androidStorage: "Allow storage access",
  },
  languageAria: "Idioma",
  languageHint: "Mais idiomas aparecerão aqui conforme as traduções forem adicionadas.",
  progressAria: "Progresso da configuração",
  stepAria: "Etapa {{number}}: {{id}}",
  /** PC kicker above the step title. */
  stepOf: "Etapa {{number}} de {{total}}",
  pickYourStyle: "Escolha seu estilo",
  androidStorage: {
    hint:
      "Texture Manager needs All files access to read Geode’s game folder on internal storage.",
    looksGood: "Storage access looks good — Geode files can be read.",
    skipWarning:
      "You can finish setup now and grant access later from Settings or when a tool needs Geode files.",
    permissionGranted: "Acesso a todos os arquivos concedido.",
    skipFinish: "Concluir sem acesso ao armazenamento",
    recheck: "Verificar novamente",
  },
  gd: {
    notFound: "Não encontrado",
    manualOverride: "Substituição manual",
    autoDetected: "Detectado automaticamente",
    overrideActive: "Substituição ativa",
    noInstallYet: "Nenhuma instalação encontrada ainda",
    installLocation: "Local da instalação",
    applyPath: "Aplicar caminho",
    redetect: "Detectar novamente",
    notFoundWarning:
      "O Geometry Dash não foi encontrado. Você pode concluir a configuração agora e definir o caminho depois nas Configurações.",
    looksGood: "Tudo certo — este caminho será usado para os arquivos do jogo e as ferramentas.",
  },
} as const;

export default onboarding;
