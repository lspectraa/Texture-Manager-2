/**
 * @vitest-environment jsdom
 */
import { describe, expect, it } from "vitest";
import { changeAppLanguage, getAppI18n, I18N_NAMESPACES, initAppI18n } from ".";
import { APP_LANGUAGES } from "./languages";

const HOME_KEY = "navigation:tools.iconEditor.label";

describe("languages loaded on demand", () => {
  it("starts in the requested language and shows its own texts", async () => {
    const i18n = await initAppI18n("de");
    expect(i18n.language).toBe("de");
    expect(document.documentElement.lang).toMatch(/^de/);
    expect(i18n.hasResourceBundle("de", "common")).toBe(true);
    expect(i18n.hasResourceBundle("ja", "common")).toBe(false);
  });

  it("loads every registered language with all namespaces", async () => {
    const english = getAppI18n().getFixedT("en");
    const labels = new Set<string>();
    for (const { code } of APP_LANGUAGES) {
      await changeAppLanguage(code);
      expect(getAppI18n().language).toBe(code);
      for (const namespace of I18N_NAMESPACES) {
        expect(getAppI18n().hasResourceBundle(code, namespace), `${code}/${namespace}`).toBe(true);
      }
      labels.add(getAppI18n().t(HOME_KEY));
    }
    expect(english(HOME_KEY)).not.toBe(HOME_KEY);
    expect(labels.size).toBeGreaterThan(5);
  });

  it("keeps the language that was asked for last", async () => {
    await Promise.all([changeAppLanguage("fr"), changeAppLanguage("en"), changeAppLanguage("ko")]);
    expect(getAppI18n().language).toBe("ko");
    await Promise.all([changeAppLanguage("ru"), changeAppLanguage("en")]);
    expect(getAppI18n().language).toBe("en");
    expect(document.documentElement.lang).toMatch(/^en/);
  });
});
