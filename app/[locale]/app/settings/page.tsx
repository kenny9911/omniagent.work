import { notFound } from "next/navigation";
import { SettingsPanel } from "@/components/workspace/settings-panel";
import { requirePageSession } from "@/lib/auth/session";
import { getProfile, listProviderConfigs, type TenantContext } from "@/lib/db/repositories";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { isLocale } from "@/lib/i18n/config";

export const dynamic = "force-dynamic";

export default async function SettingsPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const user = await requirePageSession(locale);
  const context: TenantContext = { organizationId: user.organizationId, actorId: user.id, role: user.role };
  const profile = getProfile(context);
  if (!profile) notFound();
  const providers = user.role === "owner" || user.role === "admin" ? listProviderConfigs(context) : [];
  return <SettingsPanel dictionary={getDictionary(locale)} locale={locale} initialProfile={profile} initialProviders={providers} />;
}
