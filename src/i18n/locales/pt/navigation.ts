const navigation = {
  title: "Navegação",
  showPanel: "Mostrar navegação",
  hidePanel: "Ocultar navegação",
  home: "Início",
  settings: "Configurações",
  copyrightAria: "Direitos autorais e sobre",
  copyrightTitle: "© {{holder}} {{year}}",
  comingSoonTitle: "{{tool}} — em breve",
  homeScreen: {
    eyebrow: "Ferramentas de textura",
    title: "No que você quer trabalhar?",
    splash: {
      general: [
        "No que você quer trabalhar?",
        "Escolha uma ferramenta e comece.",
        "Sheets, ícones, brilho — o que vem agora?",
        "Outro pack, outro dia.",
        "Vamos deixar algo bonito.",
      ],
      morning: ["Bom dia. O que vem primeiro?", "Começo fresco — qual ferramenta?"],
      afternoon: ["Sessão da tarde. O que estamos fazendo?"],
      evening: ["Noite no estúdio. O que está na lista?", "Mais uma sheet antes de parar?"],
      night: ["Sessão noturna de texturas?", "Os ícones podem esperar… ou não."],
      monday: ["Segunda. Comece com um ajuste pequeno."],
      friday: ["Sexta. Um pack antes do fim de semana?"],
      weekend: ["Projeto de fim de semana.", "Sem pressa — escolha algo divertido."],
    },
    pathLead: "Passe o mouse sobre uma ferramenta para ver a prévia. Clique uma vez para entrar.",
    wordmarkCopyright: "{{year}} {{holder}}",
    sectionIndex: "{{index}} · {{count}}",
    toolsReady: "ferramentas prontas",
    toolsAvailableAria: "{{count}} ferramentas disponíveis",
    comingSoonCount: "+{{count}} em breve",
    cardComingSoon: "Em breve",
    aboutTitle: "Sobre",
    aboutSubtitle: "Copyright, licença e links",
    aboutCardLabel: "Copyright e sobre",
    openPacksFolder: "Abrir pasta de packs",
    openGameFiles: "Abrir arquivos do jogo",
    openSaveFolder: "Abrir pasta de save",
    utilitiesAria: "Atalhos rápidos de pastas",
    openPacksFolderFailed: "Não foi possível abrir a pasta de packs. O Geometry Dash está instalado?",
    openGameFilesFailed: "Não foi possível abrir a pasta do jogo. O Geometry Dash está instalado?",
    openSaveFolderFailed: "Não foi possível abrir a pasta de save.",
  },
  sections: {
    design: {
      title: "Design e efeitos",
      subtitle: "Ícones, brilho, botões e partículas",
    },
    sheets: {
      title: "Gamesheets",
      subtitle: "Divida, junte, redimensione e melhore as sheets",
    },
    batch: {
      title: "Ferramentas de packs",
      subtitle: "Altere muitos arquivos de uma vez",
    },
  },
  tools: {
    iconEditor: {
      label: "Editor de ícones",
      description: "Edite as partes, cores e posição de um ícone.",
    },
    glowMaker: {
      label: "Criador de brilho",
      description: "Adicione um brilho ao redor dos seus ícones.",
    },
    geodeButtons: {
      label: "Sprites Geode",
      shortLabel: "Sprites Geode",
      description: "Monte o gamesheet de sprites de menu Geode.",
    },
    menuRecolor: {
      label: "Menu Recolor",
      shortLabel: "Recolor",
      description: "Recolor menu sprites with hue bands.",
    },
    menuMaker: {
      label: "Menu Maker",
      shortLabel: "Menu Maker",
      description: "Crie os botões do menu com os seus modelos e símbolos.",
    },
    fontMaker: {
      label: "Font Maker",
      shortLabel: "Font Maker",
      description: "Crie arquivos de fonte do Geometry Dash com qualquer fonte do seu computador.",
    },
    particleEditor: {
      label: "Editor de partículas",
      shortLabel: "Partículas",
      description: "Crie e ajuste efeitos de partículas.",
    },
    splitter: {
      label: "Divisor",
      description: "Corte um gamesheet em sprites individuais.",
    },
    merger: {
      label: "Combinador",
      description: "Junte os sprites de volta em um gamesheet.",
    },
    porter: {
      label: "Conversor",
      description: "Crie versões HD, UHD ou de baixa qualidade de uma sheet.",
    },
    upscaler: {
      label: "Upscaler",
      description: "Deixe os sprites mais nítidos e maiores, ou atualize-os para o jogo mais recente.",
    },
    randomizer: {
      label: "Randomizador",
      description: "Misture ícones. Guarde o código para reutilizar a mesma mistura.",
    },
    massFx: {
      label: "Mass FX",
      description:
        "Adicione efeitos de camada no estilo do Photoshop a todos os ícones de um pacote.",
    },
    audio: {
      label: "Áudio",
      description: "Substitua a música e os sons do jogo em um pack.",
    },
    convertToNewVersion: {
      label: "Conversor de versão",
      shortLabel: "Conversor de versão",
      description: "Adicione sprites que faltam para o pack funcionar no jogo mais recente.",
    },
    showcase: {
      label: "Showcase",
      description: "Crie uma imagem limpa do que um pack muda, pronta para publicar.",
    },
    texturePackInstaller: {
      label: "Instalador de texture packs",
      shortLabel: "Instalador",
      description: "Adicione texture packs ao Geometry Dash.",
    },
  },
  appPages: {
    kicker: "App",
    settingsDescription: "Aparência, idioma, caminhos e atualizações.",
    aboutDescription: "Versão, direitos autorais e links.",
    onboardingTitle: "Boas-vindas",
    onboardingDescription: "Configuração inicial de idioma, estilo e Geometry Dash.",
  },
  dock: {
    aria: "Ferramentas",
    scrollPrevAria: "Rolar ferramentas para a esquerda",
    scrollNextAria: "Rolar ferramentas para a direita",
  },
  sidePanel: {
    resizeAria: "Redimensionar o painel lateral",
    resizeValue: "{{px}} pixels de largura",
  },
  mobile: {
    cards: {
      design: {
        name: "Ícones e efeitos",
        description: "Edite ícones, brilhos, sprites do menu e partículas.",
      },
      sheets: {
        name: "Cortar e juntar",
        description: "Corte uma folha, junte sprites ou porte um pack.",
      },
      packs: {
        name: "Misturar e instalar",
        description: "Misture ícones ou instale um pack de texturas.",
      },
    },
    openPacks: "Abrir packs",
    openGeodeFiles: "Abrir arquivos do Geode",
    storageAccess: "Acesso ao armazenamento",
    openReportAria: "Abrir relatório",
    closeSheetAria: "Fechar",
    sectionShortcutAria: "{{section}}, open first tool",
    backAria: "Back",
    showDrawerAria: "Show {{panel}}",
  },
} as const;

export default navigation;
