import i18n from "i18next";
import { initReactI18next } from "react-i18next";
import { brandName } from "../brand";
import en from "./en.json";
import nl from "./nl.json";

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

/** Initialise i18n with the shared texts plus those of the app. `{{org}}` is the organisation, `{{app}}` the app. */
export function initI18n(app: AppTranslations, appName: string) {
  void i18n.use(initReactI18next).init({
    resources: {
      en: { translation: { ...en, ...app.en } },
      nl: { translation: { ...nl, ...app.nl } },
    },
    lng: initialLanguage(),
    fallbackLng: "en",
    interpolation: { escapeValue: false, defaultVariables: { org: brandName, app: appName } },
  });
  i18n.on("languageChanged", (lng) => {
    document.documentElement.lang = lng;
  });
  document.documentElement.lang = i18n.language;
}

const locale = (lang: string) => (lang === "nl" ? "nl-NL" : "en-GB");
/** In the time zone of the browser, unless another one is given. */
export const formatDateTime = (iso: string, lang: string, timeZone?: string) => new Date(iso).toLocaleString(locale(lang), { dateStyle: "medium", timeStyle: "short", timeZone });
export const formatDate = (iso: string, lang: string) => new Date(iso).toLocaleDateString(locale(lang), { dateStyle: "long" });
/** 0 is Sunday; so was 7 January 2024. */
export const weekdayName = (day: number, lang: string, weekday: "short" | "long") => new Date(Date.UTC(2024, 0, 7 + day)).toLocaleDateString(locale(lang), { weekday, timeZone: "UTC" });
