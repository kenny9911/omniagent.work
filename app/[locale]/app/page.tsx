import { notFound } from "next/navigation";

import { Dashboard, type DashboardApproval, type DashboardRun } from "@/components/workspace/dashboard";
import { requirePageSession } from "@/lib/auth/session";
import { getDatabase } from "@/lib/db/database";
import { getProject, listProjects, type TenantContext } from "@/lib/db/repositories";
import { isLocale } from "@/lib/i18n/config";
import { getDictionary } from "@/lib/i18n/dictionaries";

interface ApprovalRow {
  id: string;
  run_id: string;
  project_id: string;
  project_name: string;
  title: string;
  description: string;
  risk: DashboardApproval["risk"];
  requested_at: string;
}

export default async function DashboardPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();

  const user = await requirePageSession(locale);
  const context: TenantContext = {
    organizationId: user.organizationId,
    actorId: user.id,
    role: user.role,
  };
  const projects = listProjects(context);
  const projectDetails = projects.map((project) => getProject(context, project.id)).filter((project) => project !== null);
  const recentRuns: DashboardRun[] = projectDetails
    .flatMap((project) => project.recentRuns.map((run) => ({
      id: run.id,
      projectId: project.id,
      projectName: project.name,
      status: run.status,
      input: run.input,
      startedAt: run.startedAt,
      completedAt: run.completedAt,
      updatedAt: run.updatedAt,
    })))
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
    .slice(0, 8);

  const database = getDatabase();
  const approvalRows = database
    .prepare(
      `SELECT a.id, a.run_id, p.id AS project_id, p.name AS project_name,
              a.title, a.description, a.risk, a.requested_at
       FROM approvals a
       JOIN runs r ON r.id = a.run_id
       JOIN projects p ON p.id = r.project_id
       WHERE p.organization_id = ? AND a.status = 'pending'
       ORDER BY a.requested_at DESC
       LIMIT 10`,
    )
    .all(user.organizationId) as ApprovalRow[];
  const pendingApprovals: DashboardApproval[] = approvalRows.map((approval) => ({
    id: approval.id,
    runId: approval.run_id,
    projectId: approval.project_id,
    projectName: approval.project_name,
    title: approval.title,
    description: approval.description,
    risk: approval.risk,
    requestedAt: approval.requested_at,
  }));
  const completed = database
    .prepare(
      `SELECT COUNT(*) AS count
       FROM runs r
       JOIN projects p ON p.id = r.project_id
       WHERE p.organization_id = ? AND r.status = 'completed'`,
    )
    .get(user.organizationId) as { count: number };
  const pending = database
    .prepare(
      `SELECT COUNT(*) AS count
       FROM approvals a
       JOIN runs r ON r.id = a.run_id
       JOIN projects p ON p.id = r.project_id
       WHERE p.organization_id = ? AND a.status = 'pending'`,
    )
    .get(user.organizationId) as { count: number };

  return (
    <Dashboard
      locale={locale}
      dictionary={getDictionary(locale)}
      projects={projects}
      pendingApprovals={pendingApprovals}
      pendingApprovalCount={pending.count}
      recentRuns={recentRuns}
      completedRunCount={completed.count}
    />
  );
}
