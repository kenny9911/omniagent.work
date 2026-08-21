import { notFound } from "next/navigation";

import { AppShell } from "@/components/workspace/app-shell";
import { requirePageSession } from "@/lib/auth/session";
import { getDatabase } from "@/lib/db/database";
import { isLocale } from "@/lib/i18n/config";
import { getDictionary } from "@/lib/i18n/dictionaries";

export default async function WorkspaceLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();

  const user = await requirePageSession(locale);
  const pending = getDatabase()
    .prepare(
      `SELECT COUNT(*) AS count
       FROM approvals a
       JOIN runs r ON r.id = a.run_id
       JOIN projects p ON p.id = r.project_id
       WHERE p.organization_id = ? AND a.status = 'pending'`,
    )
    .get(user.organizationId) as { count: number };

  return (
    <AppShell
      locale={locale}
      dictionary={getDictionary(locale)}
      user={user}
      pendingApprovalCount={pending.count}
    >
      {children}
    </AppShell>
  );
}
