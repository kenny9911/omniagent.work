import { defaultLocale, resolveLocale, type Locale } from "./config";
import { en } from "./locales/en";
import { ja } from "./locales/ja";
import { ko } from "./locales/ko";
import { zhCN } from "./locales/zh-CN";
import { zhTW } from "./locales/zh-TW";

type DeepStringShape<T> = T extends string
  ? string
  : T extends readonly unknown[]
    ? { [K in keyof T]: DeepStringShape<T[K]> }
    : { [K in keyof T]: DeepStringShape<T[K]> };

/**
 * The complete user-facing copy contract.
 *
 * Its keys are inferred from the canonical English dictionary while every
 * string literal is widened to `string`. Locale dictionaries use
 * `satisfies Dictionary`, so missing, renamed, or incorrectly nested keys fail
 * TypeScript without forcing translated text to equal the English literal.
 */
export type Dictionary = DeepStringShape<typeof en>;
export type DictionaryLeaf = string;

export const dictionaries = {
  en,
  "zh-CN": zhCN,
  "zh-TW": zhTW,
  ja,
  ko,
} as const satisfies Readonly<Record<Locale, Dictionary>>;

/** Return a complete dictionary for a route, browser, or persisted locale. */
export function getDictionary(locale?: string | null): Dictionary {
  return dictionaries[resolveLocale(locale)];
}

/** The canonical fallback dictionary, useful during static generation. */
export const fallbackDictionary: Dictionary = dictionaries[defaultLocale];

export { defaultLocale, resolveLocale };
export type { Locale };
