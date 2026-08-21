import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { MarketingHome } from "@/components/marketing/marketing-home";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { isLocale, locales, type Locale } from "@/lib/i18n/config";

export function generateStaticParams() {
  return locales.map((locale) => ({ locale }));
}

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale: rawLocale } = await params;
  if (!isLocale(rawLocale)) return {};
  const dictionary = getDictionary(rawLocale);
  return {
    title: dictionary.marketing.hero.title,
    description: dictionary.marketing.hero.body,
    alternates: {
      canonical: `/${rawLocale}`,
      languages: Object.fromEntries(locales.map((locale) => [locale, `/${locale}`])),
    },
  };
}

export default async function LocaleHome({ params }: { params: Promise<{ locale: string }> }) {
  const { locale: rawLocale } = await params;
  if (!isLocale(rawLocale)) notFound();
  const locale = rawLocale as Locale;
  return <MarketingHome locale={locale} dictionary={getDictionary(locale)} />;
}
