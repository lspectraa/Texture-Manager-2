import type { AppBackgroundOption } from "../config/appBackground";
import {
  APP_BACKGROUND_RANDOM,
  DEFAULT_APP_BACKGROUND_OPACITY,
} from "../config/appBackground";
import {
  DEFAULT_APP_LANGUAGE,
  type AppLanguage,
} from "../i18n/languages";

export type AppTheme = "dark" | "light" | "system";

export type { AppLanguage };

/** `"random"` (default), a game_bg id, or a custom_*.png id. */
export type AppBackgroundSetting = typeof APP_BACKGROUND_RANDOM | string;

/** Completed first-run onboarding revision on desktop. */
export const CURRENT_ONBOARDING_VERSION = 1;
/** Mobile onboarding includes Android storage access (step 3). */
export const MOBILE_ONBOARDING_VERSION = 2;

export function requiredOnboardingVersion(mobileShell: boolean): number {
  return mobileShell ? MOBILE_ONBOARDING_VERSION : CURRENT_ONBOARDING_VERSION;
}

export type AppSettingsView = {
  geometryDashDir: string | null;
  geometryDashResolved: string;
  geometryDashDetected: string;
  geometryDashFound: boolean;
  geometryDashOverrideActive: boolean;
  defaultSheetConcurrency: number;
  theme: AppTheme;
  language: AppLanguage;
  /** `"random"`, a game background id, or a custom background id. */
  appBackground: AppBackgroundSetting;
  /** Opacity applied only to the game background image layer, from 0.1 to 1. */
  appBackgroundOpacity: number;
  /** Completed first-run onboarding revision. `0` means incomplete. */
  onboardingVersion: number;
  /** Save a copy of a library pack before Convert or Port changes it. On by default. */
  backupBeforePackChanges: boolean;
  availableAppBackgrounds: AppBackgroundOption[];
  availableCustomAppBackgrounds: AppBackgroundOption[];
  gameFilesRoot: string;
  splitCacheDir: string;
};

export type SaveAppSettingsRequest = {
  geometryDashDir?: string;
  clearGeometryDashDir?: boolean;
  defaultSheetConcurrency?: number;
  theme?: AppTheme;
  language?: AppLanguage;
  appBackground?: AppBackgroundSetting;
  appBackgroundOpacity?: number;
  onboardingVersion?: number;
  backupBeforePackChanges?: boolean;
};

export const DEFAULT_APP_SETTINGS_VIEW: AppSettingsView = {
  geometryDashDir: null,
  geometryDashResolved: "",
  geometryDashDetected: "",
  geometryDashFound: false,
  geometryDashOverrideActive: false,
  defaultSheetConcurrency: 5,
  theme: "dark",
  language: DEFAULT_APP_LANGUAGE,
  appBackground: APP_BACKGROUND_RANDOM,
  appBackgroundOpacity: DEFAULT_APP_BACKGROUND_OPACITY,
  onboardingVersion: 0,
  backupBeforePackChanges: true,
  availableAppBackgrounds: [],
  availableCustomAppBackgrounds: [],
  gameFilesRoot: "",
  splitCacheDir: "",
};
