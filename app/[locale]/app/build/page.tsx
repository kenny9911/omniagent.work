import { notFound } from "next/navigation";
import { BuilderWorkbench } from "@/components/workspace/builder-workbench";
import { isLocale } from "@/lib/i18n/config";
import { getDictionary } from "@/lib/i18n/dictionaries";

export default async function BuildPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ goal?: string }>;
}) {
  const [{ locale }, query] = await Promise.all([params, searchParams]);
  if (!isLocale(locale)) notFound();
  return <BuilderWorkbench locale={locale} dictionary={getDictionary(locale)} initialGoal={query.goal?.slice(0, 5000) ?? ""} />;
}
