import type { EnglishResources } from "./locales/en";

/** Recursively replace string leaves so other locales can differ in text. */
export type LocaleCatalog<T> = {
  [K in keyof T]: T[K] extends string
    ? string
    : T[K] extends ReadonlyArray<infer U>
      ? U extends string
        ? ReadonlyArray<string>
        : ReadonlyArray<LocaleCatalog<U>>
      : LocaleCatalog<T[K]>;
};

export type AppLocaleResources = LocaleCatalog<EnglishResources>;

/**
 * A catalog for a language that has more forms for a count than English has.
 * Russian says "1 кнопка", "3 кнопки", "5 кнопок": next to `_one` and `_other` it needs `_few` and
 * `_many`, because i18next does not go from a missing `_few` to `_other` of the same language. It
 * goes to English.
 */
export type WithPluralForms<T, Form extends string> = T extends string
  ? T
  : { [K in keyof T]: WithPluralForms<T[K], Form> } & {
      [K in keyof T as K extends `${infer Base}_one` ? `${Base}_${Form}` : never]: string;
    };

export type AppNamespace =
  | "common"
  | "navigation"
  | "onboarding"
  | "settings"
  | "tools"
  | "iconEditor"
  | "reports"
  | "errors";
