import {
  Activity,
  ArrowRight,
  Bot,
  Check,
  CircleAlert,
  FolderKanban,
  ShieldCheck,
} from "lucide-react";
import Link from "next/link";

import { HeroComposer } from "@/components/marketing/hero-composer";
import { EmptyState } from "@/components/ui/empty-state";
import { StatusDot } from "@/components/ui/status-dot";
import type { ProjectStage, ProjectSummary, RunStatus } from "@/lib/domain";
import type { Locale } from "@/lib/i18n/config";
import type { Dictionary } from "@/lib/i18n/dictionaries";

export interface DashboardApproval {
  id: string;
  runId: string;
  projectId: string;
  projectName: string;
  title: string;
  description: string;
  risk: "low" | "medium" | "high";
  requestedAt: string;
}

export interface DashboardRun {
  id: string;
  projectId: string;
  projectName: string;
  status: RunStatus;
  input: string;
  startedAt: string | null;
  completedAt: string | null;
  updatedAt: string;
}

function stageLabel(stage: ProjectStage, dictionary: Dictionary) {
  const labels: Record<ProjectStage, string> = {
    discovery: dictionary.builder.stageLabels.describe,
    brief: dictionary.builder.stageLabels.brief,
    design: dictionary.builder.stageLabels.plan,
    ready: dictionary.common.status.readyForReview,
    running: dictionary.common.status.live,
  };
  return labels[stage];
}

function runStatusLabel(status: RunStatus, dictionary: Dictionary) {
  const labels: Record<RunStatus, string> = {
    queued: dictionary.common.status.queued,
    planning: dictionary.common.status.planning,
    running: dictionary.common.status.building,
    waiting_approval: dictionary.common.status.waitingApproval,
    completed: dictionary.common.status.completed,
    failed: dictionary.common.status.failed,
    cancelled: dictionary.common.status.cancelled,
  };
  return labels[status];
}

function projectTone(stage: ProjectStage): "neutral" | "success" | "warning" | "info" {
  if (stage === "running") return "success";
  if (stage === "ready") return "warning";
  if (stage === "design" || stage === "brief") return "info";
  return "neutral";
}

function dateLabel(value: string, locale: Locale) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat(locale, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

function runIcon(status: RunStatus) {
  if (status === "completed") return <Check size={14} aria-hidden="true" />;
  if (status === "failed" || status === "cancelled") return <CircleAlert size={14} aria-hidden="true" />;
  if (status === "waiting_approval") return <ShieldCheck size={14} aria-hidden="true" />;
  return <Activity size={14} aria-hidden="true" />;
}

export function Dashboard({
  completedRunCount,
  dictionary,
  locale,
  pendingApprovalCount,
  pendingApprovals,
  projects,
  recentRuns,
}: {
  completedRunCount: number;
  dictionary: Dictionary;
  locale: Locale;
  pendingApprovalCount: number;
  pendingApprovals: DashboardApproval[];
  projects: ProjectSummary[];
  recentRuns: DashboardRun[];
}) {
  const appRoot = `/${locale}/app`;
  const resumeProject = projects[0];
  const newestProjectDate = resumeProject ? dateLabel(resumeProject.updatedAt, locale) : null;

  return (
    <div className="app-content">
      <section className="dashboard-hero" aria-labelledby="dashboard-title">
        <div className="dashboard-hero-copy">
          <h1 id="dashboard-title">{dictionary.dashboard.hero.title}</h1>
          <p>{dictionary.dashboard.hero.subtitle}</p>
          <HeroComposer locale={locale} dictionary={dictionary} compact />
        </div>
        <aside className="dashboard-snapshot" aria-label={dictionary.dashboard.resume.title}>
          <span className="snapshot-label">{dictionary.dashboard.resume.title}</span>
          {resumeProject ? (
            <>
              <div className="snapshot-metric">
                <strong>{resumeProject.name}</strong>
                <span>{dictionary.dashboard.resume.stage}: {stageLabel(resumeProject.stage, dictionary)}</span>
              </div>
              <div className="snapshot-metric">
                <strong>{String(resumeProject.agentCount).padStart(2, "0")}</strong>
                <span>
                  {resumeProject.agentCount} {dictionary.dashboard.projects.agents} · {resumeProject.workflowCount}{" "}
                  {dictionary.dashboard.projects.workflows}
                </span>
              </div>
              <Link className="snapshot-foot" href={`${appRoot}/projects/${resumeProject.id}`}>
                {dictionary.dashboard.resume.continue}
                <ArrowRight size={14} aria-hidden="true" />
              </Link>
            </>
          ) : (
            <>
              <div className="snapshot-metric">
                <strong>00</strong>
                <span>{dictionary.dashboard.empty.body}</span>
              </div>
              <Link className="snapshot-foot" href={`${appRoot}/build`}>
                {dictionary.dashboard.empty.cta}
                <ArrowRight size={14} aria-hidden="true" />
              </Link>
            </>
          )}
        </aside>
      </section>

      <section className="metric-strip" aria-label={dictionary.dashboard.hero.title}>
        <div className="metric-cell">
          <small>{dictionary.dashboard.summary.activeProjects}</small>
          <strong>{projects.length}</strong>
          <span>{newestProjectDate ? `${dictionary.dashboard.projects.updated} ${newestProjectDate}` : dictionary.common.empty.noData}</span>
        </div>
        <div className="metric-cell">
          <small>{dictionary.dashboard.summary.pendingApprovals}</small>
          <strong>{pendingApprovalCount}</strong>
          <span>{pendingApprovalCount ? dictionary.dashboard.approvals.body : dictionary.shell.header.noNotifications}</span>
        </div>
        <div className="metric-cell">
          <small>{dictionary.dashboard.summary.successfulRuns}</small>
          <strong>{completedRunCount}</strong>
          <span>{dictionary.dashboard.runs.body}</span>
        </div>
        <div className="metric-cell">
          <small>{dictionary.dashboard.summary.monthlySpend}</small>
          <strong>—</strong>
          <span>{dictionary.common.empty.notAvailable}</span>
        </div>
      </section>

      <div className="dashboard-grid">
        <section className="panel" aria-labelledby="projects-heading">
          <header className="panel-header">
            <h2 id="projects-heading">{dictionary.dashboard.projects.title}</h2>
            <Link href={`${appRoot}/projects`}>{dictionary.dashboard.projects.viewAll}</Link>
          </header>
          <div className="panel-body">
            {projects.length ? (
              <div className="project-list">
                {projects.slice(0, 6).map((project) => (
                  <Link className="project-row" href={`${appRoot}/projects/${project.id}`} key={project.id}>
                    <span className="project-main">
                      <span className="project-icon" aria-hidden="true"><FolderKanban size={18} /></span>
                      <span>
                        <strong>{project.name}</strong>
                        <p>{project.summary || project.objective}</p>
                      </span>
                    </span>
                    <StatusDot label={stageLabel(project.stage, dictionary)} tone={projectTone(project.stage)} />
                    <span className="project-meta">
                      {project.agentCount} {dictionary.dashboard.projects.agents}<br />
                      {project.workflowCount} {dictionary.dashboard.projects.workflows}
                    </span>
                    <ArrowRight size={15} aria-hidden="true" />
                  </Link>
                ))}
              </div>
            ) : (
              <EmptyState
                icon={Bot}
                title={dictionary.dashboard.empty.title}
                description={dictionary.dashboard.empty.body}
                action={dictionary.dashboard.empty.cta}
                href={`${appRoot}/build`}
              />
            )}
          </div>
        </section>

        <div style={{ display: "grid", gap: 22, alignContent: "start" }}>
          <section className="panel" aria-labelledby="approvals-heading">
            <header className="panel-header">
              <h2 id="approvals-heading">{dictionary.dashboard.approvals.title}</h2>
              <Link href={`${appRoot}/approvals`}>{dictionary.dashboard.approvals.review}</Link>
            </header>
            <div className="panel-body">
              {pendingApprovals.length ? pendingApprovals.slice(0, 3).map((approval) => (
                <article className="approval-card" key={approval.id}>
                  <div className="approval-card-top">
                    <span className="project-meta">{approval.projectName} · {dateLabel(approval.requestedAt, locale)}</span>
                    <StatusDot label={dictionary.common.risk[approval.risk]} tone={approval.risk === "high" ? "danger" : "warning"} />
                  </div>
                  <h3>{dictionary.approvals.detail.artifactTitle}</h3>
                  <p>{dictionary.approvals.detail.artifactBody}</p>
                  <div className="approval-card-actions">
                    <Link className="button button-dark button-small" href={`${appRoot}/approvals?approval=${approval.id}`}>
                      {dictionary.common.actions.view}
                      <ArrowRight size={13} aria-hidden="true" />
                    </Link>
                  </div>
                </article>
              )) : (
                <EmptyState
                  icon={ShieldCheck}
                  title={dictionary.shell.header.noNotifications}
                  description={dictionary.approvals.empty.body}
                />
              )}
            </div>
          </section>

          <section className="panel" aria-labelledby="runs-heading">
            <header className="panel-header">
              <h2 id="runs-heading">{dictionary.dashboard.runs.title}</h2>
              <Link href={`${appRoot}/runs`}>{dictionary.dashboard.runs.view}</Link>
            </header>
            <div className="panel-body">
              {recentRuns.length ? (
                <div className="activity-list">
                  {recentRuns.slice(0, 5).map((run) => (
                    <Link className="activity-item" href={`${appRoot}/projects/${run.projectId}`} key={run.id}>
                      <span className="activity-icon">{runIcon(run.status)}</span>
                      <span>
                        <p>{run.projectName}</p>
                        <small>{runStatusLabel(run.status, dictionary)} · {dateLabel(run.updatedAt, locale)}</small>
                      </span>
                    </Link>
                  ))}
                </div>
              ) : (
                <EmptyState
                  icon={Activity}
                  title={dictionary.dashboard.runs.title}
                  description={dictionary.common.empty.noData}
                />
              )}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
