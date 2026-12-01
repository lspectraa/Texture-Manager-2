import {
  TOOL_NAV_SECTIONS,
  type AppToolId,
} from "../../../config/toolNavigation";
import { pathSectionNumber } from "../../../config/pathHome";

/** Section accent used by the PC tool chrome (SPEC §4: Design cyan, Gamesheets sky, Pack amber, app sky). */
export type ChromeAccent = "cyan" | "sky" | "amber";

/** Pages that get the PC crescent header: every tool plus the app pages. */
export type ChromePageId = AppToolId | "settings" | "about" | "onboarding";

export type ToolChromeMeta = {
  id: ChromePageId;
  accent: ChromeAccent;
  /** Two-digit kicker number: "01"…"03" for sections, "00" for app pages (mock PAGE_META). */
  number: string;
  /** i18n key (navigation namespace) of the kicker label. */
  kickerKey: string;
  /** i18n key (navigation namespace) of the title. */
  titleKey: string;
  /** i18n key (navigation namespace) of the one-line description. */
  descriptionKey: string;
};

/** Settings / About / Onboarding sit under "00  App" in sky (mock PAGE_META). */
const APP_PAGES: Readonly<Record<"settings" | "about" | "onboarding", Omit<ToolChromeMeta, "id">>> = {
  settings: {
    accent: "sky",
    number: "00",
    kickerKey: "appPages.kicker",
    titleKey: "settings",
    descriptionKey: "appPages.settingsDescription",
  },
  about: {
    accent: "sky",
    number: "00",
    kickerKey: "appPages.kicker",
    titleKey: "homeScreen.aboutTitle",
    descriptionKey: "appPages.aboutDescription",
  },
  onboarding: {
    accent: "sky",
    number: "00",
    kickerKey: "appPages.kicker",
    titleKey: "appPages.onboardingTitle",
    descriptionKey: "appPages.onboardingDescription",
  },
};

function accentOf(sectionAccent: string): ChromeAccent {
  return sectionAccent === "cyan" || sectionAccent === "amber" ? sectionAccent : "sky";
}

export function toolChromeMeta(id: ChromePageId): ToolChromeMeta {
  if (id === "settings" || id === "about" || id === "onboarding") {
    return { id, ...APP_PAGES[id] };
  }
  const sectionIndex = TOOL_NAV_SECTIONS.findIndex((section) =>
    section.tools.some((tool) => tool.id === id),
  );
  const section = TOOL_NAV_SECTIONS[sectionIndex];
  const tool = section?.tools.find((entry) => entry.id === id);
  return {
    id,
    accent: section ? accentOf(section.accent) : "sky",
    number: pathSectionNumber(Math.max(0, sectionIndex)),
    kickerKey: section?.title ?? "appPages.kicker",
    titleKey: tool?.label ?? "home",
    descriptionKey: tool?.description ?? "appPages.settingsDescription",
  };
}
