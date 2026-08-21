import { Activity, ArrowRight, Bot, Boxes, CheckCircle2, Clock3, FolderKanban, ShieldCheck, Workflow } from "lucide-react";
import Link from "next/link";
import type { Dictionary } from "@/lib/i18n/dictionaries";
import type { Locale } from "@/lib/i18n/config";
import type { ProjectStage, ProjectSummary, RunStatus } from "@/lib/domain";

export interface SectionRun {
  id: string;
  projectId: string;
  projectName: string;
  status: RunStatus;
  input: string;
  createdAt: string;
}

export interface SectionApproval {
  id: string;
  projectId: string;
  projectName: string;
  title: string;
  description: string;
  risk: "low" | "medium" | "high";
  requestedAt: string;
}

export function SectionPage({
  section,
  locale,
  dictionary,
  projects,
  runs,
  approvals,
}: {
  section: string;
  locale: Locale;
  dictionary: Dictionary;
  projects: ProjectSummary[];
  runs: SectionRun[];
  approvals: SectionApproval[];
}) {
  const appRoot = `/${locale}/app`;
  const sectionCopy = getSectionCopy(section, dictionary);

  return (
    <div className="app-content">
      <header className="page-head"><div><p className="eyebrow">OMNI / {sectionCopy.title}</p><h1>{sectionCopy.title}</h1><p>{sectionCopy.body}</p></div><Link href={`${appRoot}/build`} className="button button-acid"><Boxes size={16} aria-hidden="true" />{dictionary.shell.header.newProject}</Link></header>

      {section === "projects" ? (
        <section className="panel"><div className="panel-header"><h2>{dictionary.dashboard.projects.title}</h2><span className="mono" style={{ fontSize: ".62rem" }}>{projects.length} {dictionary.common.labels.all}</span></div><div className="panel-body">{projects.length ? <div className="project-list">{projects.map((project) => <Link className="project-row" href={`${appRoot}/projects/${project.id}`} key={project.id}><span className="project-main"><span className="project-icon" aria-hidden="true"><FolderKanban size={18} /></span><span><strong>{project.name}</strong><p>{project.summary}</p></span></span><span className="status-pill status-success"><span />{projectStageLabel(project.stage, dictionary)}</span><span className="project-meta">{project.agentCount} {dictionary.dashboard.projects.agents}<br />{project.workflowCount} {dictionary.dashboard.projects.workflows}</span><ArrowRight size={15} aria-hidden="true" /></Link>)}</div> : <Empty dictionary={dictionary} icon={FolderKanban} />}</div></section>
      ) : null}

      {section === "runs" ? (
        <section className="panel"><div className="panel-header"><h2>{dictionary.runs.header.live}</h2><span className="mono" style={{ fontSize: ".62rem" }}>{runs.length}</span></div><div className="panel-body"><div className="data-table-wrap"><table className="data-table"><caption className="sr-only">{dictionary.runs.header.title}</caption><thead><tr><th>{dictionary.runs.table.run}</th><th>{dictionary.runs.table.project}</th><th>{dictionary.runs.table.status}</th><th>{dictionary.runs.table.started}</th></tr></thead><tbody>{runs.map((run) => <tr key={run.id}><td><Link href={`${appRoot}/projects/${run.projectId}`} className="mono">{run.id.slice(0, 8)}</Link></td><td><strong>{run.projectName}</strong><br /><small>{run.input.slice(0, 90)}</small></td><td><span className={`status-pill ${run.status === "completed" ? "status-success" : run.status === "waiting_approval" ? "status-warning" : "status-info"}`}><span />{runStatusLabel(run.status, dictionary)}</span></td><td className="mono"><time dateTime={run.createdAt}>{formatDateTime(run.createdAt, locale)}</time></td></tr>)}</tbody></table></div>{runs.length ? null : <Empty dictionary={dictionary} icon={Activity} />}</div></section>
      ) : null}

      {section === "approvals" ? (
        <div className="dashboard-grid"><section className="panel"><div className="panel-header"><h2>{dictionary.approvals.header.pending}</h2><span className="status-pill status-warning"><span />{approvals.length}</span></div><div className="panel-body">{approvals.length ? approvals.map((approval) => <article className="approval-card" key={approval.id}><div className="approval-card-top"><span className="project-meta">{approval.projectName}</span><span className={`status-pill ${approval.risk === "high" ? "status-danger" : "status-warning"}`}><span />{dictionary.common.risk[approval.risk]}</span></div><h3>{approval.title}</h3><p>{approval.description}</p><div className="approval-card-actions"><Link className="button button-dark button-small" href={`${appRoot}/projects/${approval.projectId}`}>{dictionary.approvals.card.viewDetails}<ArrowRight size={13} /></Link></div></article>) : <Empty dictionary={dictionary} icon={ShieldCheck} title={dictionary.approvals.empty.title} body={dictionary.approvals.empty.body} />}</div></section><aside className="panel"><div className="panel-header"><h2>{dictionary.approvals.header.history}</h2></div><div className="panel-body"><Empty dictionary={dictionary} icon={CheckCircle2} title={dictionary.approvals.empty.historyTitle} body={dictionary.approvals.empty.historyBody} /></div></aside></div>
      ) : null}

      {!['projects', 'runs', 'approvals'].includes(section) ? (
        <div className="dashboard-grid">
          <section className="panel"><div className="panel-header"><h2>{sectionCopy.title}</h2><span className="status-pill status-info"><span />{dictionary.common.status.live}</span></div><div className="panel-body"><div className="how-grid" style={{ gridTemplateColumns: "repeat(3, 1fr)" }}><Feature icon={Bot} title={sectionCopy.featureOne} body={sectionCopy.body} /><Feature icon={Workflow} title={sectionCopy.featureTwo} body={dictionary.marketing.howItWorks.stepTwoBody} /><Feature icon={ShieldCheck} title={sectionCopy.featureThree} body={dictionary.marketing.governance.approvalsBody} /></div></div></section>
          <aside className="panel"><div className="panel-header"><h2>{dictionary.project.overview.nextStep}</h2></div><div className="panel-body"><div className="activity-list"><div className="activity-item"><span className="activity-icon"><CheckCircle2 size={13} /></span><div><p>{dictionary.builder.brief.approved}</p><small>{dictionary.common.status.completed}</small></div></div><div className="activity-item"><span className="activity-icon"><Clock3 size={13} /></span><div><p>{dictionary.builder.plan.approveAndBuild}</p><small>{dictionary.common.status.readyForReview}</small></div></div></div><Link href={section === "gateway" ? `${appRoot}/settings` : `${appRoot}/build`} className="button button-dark button-small" style={{ marginTop: 17 }}>{section === "gateway" ? dictionary.providers.header.addProvider : dictionary.shell.header.newProject}<ArrowRight size={13} /></Link></div></aside>
        </div>
      ) : null}
    </div>
  );
}

function Feature({ icon: Icon, title, body }: { icon: typeof Bot; title: string; body: string }) {
  return <article className="agent-card" style={{ minHeight: 205 }}><span className="project-icon" aria-hidden="true"><Icon size={17} /></span><h3 style={{ marginTop: 35 }}>{title}</h3><p>{body}</p></article>;
}

function Empty({ dictionary, icon: Icon, title, body }: { dictionary: Dictionary; icon: typeof Bot; title?: string; body?: string }) {
  return <div className="empty-state"><span className="empty-state-icon" aria-hidden="true"><Icon size={20} /></span><h3>{title ?? dictionary.common.empty.nothingHere}</h3><p>{body ?? dictionary.common.empty.noData}</p></div>;
}

function projectStageLabel(stage: ProjectStage, dictionary: Dictionary) {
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

function formatDateTime(value: string, locale: Locale) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(date);
}

function getSectionCopy(section: string, dictionary: Dictionary) {
  const labels: Record<string, { title: string; body: string; featureOne: string; featureTwo: string; featureThree: string }> = {
    projects: { title: dictionary.shell.nav.projects, body: dictionary.dashboard.projects.title, featureOne: dictionary.project.overview.objective, featureTwo: dictionary.project.overview.team, featureThree: dictionary.project.overview.workflow },
    runs: { title: dictionary.runs.header.title, body: dictionary.runs.header.body, featureOne: dictionary.runs.detail.timeline, featureTwo: dictionary.runs.detail.artifacts, featureThree: dictionary.runs.detail.approval },
    approvals: { title: dictionary.approvals.header.title, body: dictionary.approvals.header.body, featureOne: dictionary.approvals.card.action, featureTwo: dictionary.approvals.card.evidence, featureThree: dictionary.approvals.card.risk },
    agents: { title: dictionary.shell.nav.agents, body: dictionary.builder.plan.body, featureOne: dictionary.builder.plan.agentTeam, featureTwo: dictionary.builder.plan.tools, featureThree: dictionary.builder.plan.models },
    workflows: { title: dictionary.shell.nav.workflows, body: dictionary.builder.plan.summary, featureOne: dictionary.builder.plan.workflow, featureTwo: dictionary.builder.plan.failureBehavior, featureThree: dictionary.builder.plan.approvalGates },
    templates: { title: dictionary.shell.nav.templates, body: dictionary.marketing.useCases.body, featureOne: dictionary.marketing.useCases.salesTitle, featureTwo: dictionary.marketing.useCases.supportTitle, featureThree: dictionary.marketing.useCases.operationsTitle },
    connections: { title: dictionary.shell.nav.connections, body: dictionary.marketing.models.body, featureOne: dictionary.providers.form.providerType, featureTwo: dictionary.builder.brief.integrations, featureThree: dictionary.builder.plan.environment },
    knowledge: { title: dictionary.shell.nav.knowledge, body: dictionary.builder.describe.addContext, featureOne: dictionary.builder.shared.sources, featureTwo: dictionary.builder.brief.integrations, featureThree: dictionary.marketing.governance.permissionsTitle },
    evaluations: { title: dictionary.shell.nav.evaluations, body: dictionary.builder.test.body, featureOne: dictionary.builder.test.cases, featureTwo: dictionary.builder.test.coverage, featureThree: dictionary.builder.brief.acceptanceTests },
    analytics: { title: dictionary.shell.nav.analytics, body: dictionary.providers.usage.body, featureOne: dictionary.runs.metrics.successRate, featureTwo: dictionary.runs.metrics.averageDuration, featureThree: dictionary.providers.usage.cost },
    gateway: { title: dictionary.providers.header.title, body: dictionary.providers.header.body, featureOne: dictionary.providers.overview.configured, featureTwo: dictionary.providers.routing.title, featureThree: dictionary.providers.usage.title },
    environments: { title: dictionary.shell.nav.environments, body: dictionary.builder.deploy.body, featureOne: dictionary.builder.deploy.environment, featureTwo: dictionary.builder.plan.approvalGates, featureThree: dictionary.builder.deploy.rollback },
    policies: { title: dictionary.shell.nav.policies, body: dictionary.marketing.governance.body, featureOne: dictionary.marketing.governance.permissionsTitle, featureTwo: dictionary.marketing.governance.approvalsTitle, featureThree: dictionary.marketing.governance.auditTitle },
    audit: { title: dictionary.shell.nav.audit, body: dictionary.marketing.governance.auditBody, featureOne: dictionary.runs.detail.timeline, featureTwo: dictionary.project.versions.title, featureThree: dictionary.approvals.detail.immutable },
    billing: { title: dictionary.shell.nav.billing, body: dictionary.settings.billing.body, featureOne: dictionary.settings.billing.usage, featureTwo: dictionary.settings.billing.budget, featureThree: dictionary.settings.billing.invoices },
  };
  return labels[section] ?? { title: section, body: dictionary.common.empty.noData, featureOne: dictionary.builder.plan.summary, featureTwo: dictionary.builder.plan.workflow, featureThree: dictionary.builder.plan.approvalGates };
}
