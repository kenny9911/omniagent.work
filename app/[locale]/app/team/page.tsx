import { notFound } from "next/navigation";
import { TeamPanel } from "@/components/workspace/team-panel";
import { requirePageSession } from "@/lib/auth/session";
import { listMembers, listPendingInvitations, type TenantContext } from "@/lib/db/repositories";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { isLocale } from "@/lib/i18n/config";

export const dynamic = "force-dynamic";

export default async function TeamPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const user = await requirePageSession(locale);
  const context: TenantContext = { organizationId: user.organizationId, actorId: user.id, role: user.role };
  return <TeamPanel dictionary={getDictionary(locale)} locale={locale} initialMembers={listMembers(context)} initialInvitations={listPendingInvitations(context)} canManage={user.role === "owner" || user.role === "admin"} />;
}
