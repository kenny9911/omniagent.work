import { notFound } from "next/navigation";
import { ProjectWorkbench } from "@/components/workspace/project-workbench";
import { requirePageSession } from "@/lib/auth/session";
import { getProject, type TenantContext } from "@/lib/db/repositories";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { isLocale } from "@/lib/i18n/config";
import { getRun } from "@/lib/services/runs";

export const dynamic = "force-dynamic";

export default async function ProjectPage({ params }: { params: Promise<{ locale: string; projectId: string }> }) {
  const { locale, projectId } = await params;
  if (!isLocale(locale)) notFound();
  const user = await requirePageSession(locale);
  const context: TenantContext = { organizationId: user.organizationId, actorId: user.id, role: user.role };
  const project = getProject(context, projectId);
  if (!project) notFound();
  const initialRun = project.recentRuns[0] ? getRun(context, project.recentRuns[0].id) : null;
  return <ProjectWorkbench dictionary={getDictionary(locale)} locale={locale} project={project} initialRun={initialRun} />;
}
