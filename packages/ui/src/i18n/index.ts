import i18n from "i18next";
import { initReactI18next } from "react-i18next";
import { brandName } from "../brand";
import en from "./en.json";
import nl from "./nl.json";

export * from "../dates";
export * from "./pending";

export const LANGUAGES = [
  { code: "nl", short: "NL", label: "Nederlands" },
  { code: "en", short: "EN", label: "English" },
] as const;
export type Language = (typeof LANGUAGES)[number]["code"];

const KEY = "rond.language";

/** The one that was used last in this browser. First visit: the language of the browser. */
function initialLanguage(): Language {
  try {
    const last = localStorage.getItem(KEY);
    if (last === "en" || last === "nl") return last;
  } catch {
    /* storage unavailable */
  }
  return navigator.language.toLowerCase().startsWith("nl") ? "nl" : "en";
}

export const currentLanguage = (): Language => (i18n.language === "nl" ? "nl" : "en");

/** Shows the interface in another language and remembers it in this browser. */
export function showLanguage(lang: Language) {
  try {
    localStorage.setItem(KEY, lang);
  } catch {
    /* storage unavailable */
  }
  void i18n.changeLanguage(lang);
}

export interface AppTranslations {
  en: Record<string, unknown>;
  nl: Record<string, unknown>;
}

/** The app has groups of its own, but shares `errors`: a code is looked up there wherever it comes from. */
const merge = (shared: typeof en, own: Record<string, unknown>) => ({ ...shared, ...own, errors: { ...shared.errors, ...(own.errors as object) } });

/** Initialise i18n with the shared texts plus those of the app. `{{org}}` is the organisation, `{{app}}` the app. */
export function initI18n(app: AppTranslations, appName: string) {
  void i18n.use(initReactI18next).init({
    resources: { en: { translation: merge(en, app.en) }, nl: { translation: merge(nl, app.nl) } },
    lng: initialLanguage(),
    fallbackLng: "en",
    interpolation: { escapeValue: false, defaultVariables: { org: brandName, app: appName } },
  });
  i18n.on("languageChanged", (lng) => {
    document.documentElement.lang = lng;
  });
  document.documentElement.lang = i18n.language;
}
