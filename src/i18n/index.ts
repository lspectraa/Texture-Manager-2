import i18n from "i18next";
import { initReactI18next } from "react-i18next";
import { applyDocumentLocale } from "./documentLocale";
import {
  DEFAULT_APP_LANGUAGE,
  type AppLanguage,
} from "./languages";
import en from "./locales/en";
import type { AppLocaleResources } from "./types";

export const I18N_NAMESPACES = [
  "common",
  "navigation",
  "onboarding",
  "settings",
  "tools",
  "iconEditor",
  "reports",
  "errors",
] as const;

/**
 * English is the fallback for every language, so it ships with the app. The other languages are
 * separate files that are read when they are used.
 */
const LOCALE_LOADERS: Record<
  Exclude<AppLanguage, "en">,
  () => Promise<{ default: AppLocaleResources }>
> = {
  es: () => import("./locales/es"),
  ru: () => import("./locales/ru"),
  pt: () => import("./locales/pt"),
  de: () => import("./locales/de"),
  fr: () => import("./locales/fr"),
  zh: () => import("./locales/zh"),
  ko: () => import("./locales/ko"),
  ja: () => import("./locales/ja"),
  vi: () => import("./locales/vi"),
};

/** Adds the texts of `language` to i18next. The app stays usable in English if that fails. */
async function loadLocale(language: AppLanguage): Promise<void> {
  if (language === "en" || i18n.hasResourceBundle(language, "common")) {
    return;
  }
  try {
    const { default: resources } = await LOCALE_LOADERS[language]();
    for (const namespace of I18N_NAMESPACES) {
      i18n.addResourceBundle(language, namespace, resources[namespace]);
    }
  } catch (error) {
    console.error(`[i18n] Could not load language "${language}"`, error);
  }
}

/** The language asked for last. A slower, older request must not replace it. */
let requestedLanguage: AppLanguage | null = null;

let initialized = false;

async function showLanguage(language: AppLanguage): Promise<void> {
  await loadLocale(language);
  if (requestedLanguage !== language) {
    return;
  }
  if (i18n.language !== language) {
    await i18n.changeLanguage(language);
  }
  applyDocumentLocale(language);
}

export async function initAppI18n(
  language: AppLanguage = DEFAULT_APP_LANGUAGE,
): Promise<typeof i18n> {
  requestedLanguage = language;
  if (!initialized) {
    await i18n.use(initReactI18next).init({
      resources: { en },
      lng: DEFAULT_APP_LANGUAGE,
      fallbackLng: DEFAULT_APP_LANGUAGE,
      defaultNS: "common",
      ns: [...I18N_NAMESPACES],
      interpolation: {
        escapeValue: false,
      },
      returnNull: false,
      // Surface missing keys in development.
      saveMissing: import.meta.env.DEV,
      missingKeyHandler: import.meta.env.DEV
        ? (_lngs, ns, key) => {
            console.warn(`[i18n] Missing key: ${ns}:${key}`);
          }
        : undefined,
    });
    initialized = true;
  }
  await showLanguage(language);
  return i18n;
}

export async function changeAppLanguage(language: AppLanguage): Promise<void> {
  if (!initialized) {
    await initAppI18n(language);
    return;
  }
  requestedLanguage = language;
  await showLanguage(language);
}

export function getAppI18n() {
  return i18n;
}

export default i18n;
