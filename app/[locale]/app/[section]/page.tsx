import { notFound } from "next/navigation";
import { SectionPage, type SectionApproval } from "@/components/workspace/section-page";
import { requirePageSession } from "@/lib/auth/session";
import { getDatabase } from "@/lib/db/database";
import { listProjects, type TenantContext } from "@/lib/db/repositories";
import { isLocale } from "@/lib/i18n/config";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { listRuns } from "@/lib/services/runs";

const sections = new Set(["projects", "runs", "approvals", "agents", "workflows", "templates", "connections", "knowledge", "evaluations", "analytics", "gateway", "environments", "policies", "audit", "billing"]);

interface ApprovalRow { id: string; project_id: string; project_name: string; title: string; description: string; risk: SectionApproval["risk"]; requested_at: string }

export default async function WorkspaceSectionPage({ params }: { params: Promise<{ locale: string; section: string }> }) {
  const { locale, section } = await params;
  if (!isLocale(locale) || !sections.has(section)) notFound();
  const user = await requirePageSession(locale);
  const context: TenantContext = { organizationId: user.organizationId, actorId: user.id, role: user.role };
  const projects = listProjects(context);
  const runs = listRuns(context).map((run) => ({ id: run.id, projectId: run.projectId, projectName: run.projectName, status: run.status, input: run.input, createdAt: run.createdAt }));
  const rows = getDatabase().prepare(`SELECT a.id, p.id AS project_id, p.name AS project_name, a.title, a.description, a.risk, a.requested_at FROM approvals a JOIN runs r ON r.id = a.run_id JOIN projects p ON p.id = r.project_id WHERE p.organization_id = ? AND a.status = 'pending' ORDER BY a.requested_at DESC`).all(user.organizationId) as ApprovalRow[];
  const approvals = rows.map((row) => ({ id: row.id, projectId: row.project_id, projectName: row.project_name, title: row.title, description: row.description, risk: row.risk, requestedAt: row.requested_at }));
  return <SectionPage section={section} locale={locale} dictionary={getDictionary(locale)} projects={projects} runs={runs} approvals={approvals} />;
}
