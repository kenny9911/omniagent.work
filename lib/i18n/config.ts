export const locales = ["en", "zh-CN", "zh-TW", "ja", "ko"] as const;
export type Locale = (typeof locales)[number];
export const defaultLocale: Locale = "en";

export const localeLabels: Record<Locale, string> = {
  en: "English",
  "zh-CN": "简体中文",
  "zh-TW": "繁體中文",
  ja: "日本語",
  ko: "한국어",
};

export const localeAccessibilityLabels: Readonly<
  Record<Locale, { changeLanguage: string; languageMenu: string; mainNavigation: string; skipToContent: string }>
> = {
  en: {
    changeLanguage: "Change language",
    languageMenu: "Language",
    mainNavigation: "Main navigation",
    skipToContent: "Skip to content",
  },
  "zh-CN": {
    changeLanguage: "切换语言",
    languageMenu: "语言",
    mainNavigation: "主导航",
    skipToContent: "跳到主要内容",
  },
  "zh-TW": {
    changeLanguage: "切換語言",
    languageMenu: "語言",
    mainNavigation: "主導覽",
    skipToContent: "跳至主要內容",
  },
  ja: {
    changeLanguage: "言語を変更",
    languageMenu: "言語",
    mainNavigation: "メインナビゲーション",
    skipToContent: "メインコンテンツへ移動",
  },
  ko: {
    changeLanguage: "언어 변경",
    languageMenu: "언어",
    mainNavigation: "주요 탐색",
    skipToContent: "본문으로 건너뛰기",
  },
};

export function isLocale(value: string): value is Locale {
  return locales.includes(value as Locale);
}

/** Resolve browser, route, or persisted locale values to a supported locale. */
export function resolveLocale(value?: string | null): Locale {
  if (!value) return defaultLocale;

  const normalized = value.trim().replaceAll("_", "-");
  if (isLocale(normalized)) return normalized;

  const lower = normalized.toLowerCase();
  if (lower === "zh" || lower === "zh-cn" || lower === "zh-sg" || lower.startsWith("zh-hans")) {
    return "zh-CN";
  }
  if (lower === "zh-tw" || lower === "zh-hk" || lower === "zh-mo" || lower.startsWith("zh-hant")) {
    return "zh-TW";
  }
  if (lower === "ja" || lower.startsWith("ja-")) return "ja";
  if (lower === "ko" || lower.startsWith("ko-")) return "ko";
  if (lower === "en" || lower.startsWith("en-")) return "en";

  return defaultLocale;
}
