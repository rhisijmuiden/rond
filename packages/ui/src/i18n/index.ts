import i18n from "i18next";
import { initReactI18next } from "react-i18next";
import { brandName } from "../brand";
import en from "./en.json";
import nl from "./nl.json";

export * from "../dates";

export const LANGUAGES = [
  { code: "nl", short: "NL", label: "Nederlands" },
  { code: "en", short: "EN", label: "English" },
] as const;
export type Language = (typeof LANGUAGES)[number]["code"];

const KEY = "rond.language";
/** Set when someone picks a language before signing in; it is stored in their account right after. */
const PENDING_KEY = "rond.language.pending";

const isLanguage = (v: unknown): v is Language => v === "en" || v === "nl";

function read(key: string): Language | null {
  try {
    const v = localStorage.getItem(key);
    return isLanguage(v) ? v : null;
  } catch {
    return null;
  }
}
function write(key: string, value: Language | null) {
  try {
    if (value) localStorage.setItem(key, value);
    else localStorage.removeItem(key);
  } catch {
    /* storage unavailable */
  }
}

/** First visit: the language of the browser. */
const initialLanguage = (): Language => read(KEY) ?? (navigator.language.toLowerCase().startsWith("nl") ? "nl" : "en");

export const currentLanguage = (): Language => (i18n.language === "nl" ? "nl" : "en");

/** Shows the interface in another language and remembers it in this browser. */
export function showLanguage(lang: Language) {
  write(KEY, lang);
  void i18n.changeLanguage(lang);
}

export const setPendingLanguage = (lang: Language) => write(PENDING_KEY, lang);
export function takePendingLanguage(): Language | null {
  const lang = read(PENDING_KEY);
  write(PENDING_KEY, null);
  return lang;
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
