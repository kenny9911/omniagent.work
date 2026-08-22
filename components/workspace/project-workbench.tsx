"use client";

import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Bot,
  Check,
  CheckCircle2,
  Code2,
  FileCheck2,
  GitBranch,
  LoaderCircle,
  Play,
  ShieldCheck,
  Sparkles,
  X,
} from "lucide-react";
import { useEffect, useState, type KeyboardEvent } from "react";
import type { Dictionary } from "@/lib/i18n/dictionaries";
import type { ProjectDetail } from "@/lib/db/repositories";
import type { Approval, ProjectStage, RunEvent, RunStatus } from "@/lib/domain";
import type { Locale } from "@/lib/i18n/config";

interface RunDetail {
  id: string;
  projectId: string;
  workflowId: string | null;
  projectName: string;
  workflowName: string | null;
  status: RunStatus;
  mode: string;
  input: string;
  runtimeKind: string | null;
  attempt: number;
  result: { finalResponse?: string; usage?: { totalTokens?: number } } | null;
  startedAt: string | null;
  completedAt: string | null;
  createdAt: string;
  events: RunEvent[];
  approvals: Approval[];
}

export function ProjectWorkbench({
  dictionary,
  locale,
  project,
  initialRun,
}: {
  dictionary: Dictionary;
  locale: Locale;
  project: ProjectDetail;
  initialRun: RunDetail | null;
}) {
  const [tab, setTab] = useState(initialRun ? "runs" : "overview");
  const [run, setRun] = useState(initialRun);
  const [runInput, setRunInput] = useState(project.objective);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const tabs = ["overview", "brief", "plan", "runs", "versions"] as const;
  const pendingApproval = run?.approvals.find((approval) => approval.status === "pending") ?? null;
  const activeRunId = run?.id ?? null;
  const activeRunStatus = run?.status ?? null;
  const modelTokens = run?.result?.usage?.totalTokens ?? null;
  const preparedArtifact = typeof run?.result?.finalResponse === "string" && run.result.finalResponse.trim()
    ? run.result.finalResponse.trim()
    : null;
  const workflow = project.workflows[0] ?? null;
  const acceptanceTests = workflow?.definition.acceptanceTests ?? [];
  const toolCalls = run?.events.filter((event) => event.type === "item.completed" && JSON.stringify(event.payload).includes("command-execution")).length ?? 0;

  useEffect(() => {
    if (!activeRunId || !activeRunStatus || ["waiting_approval", "completed", "failed", "cancelled"].includes(activeRunStatus)) return;
    const runId = activeRunId;
    const source = new EventSource(`/api/runs/${runId}/events`);

    async function refresh() {
      try {
        const response = await fetch(`/api/runs/${runId}`, { cache: "no-store" });
        const body = await response.json() as { run?: RunDetail };
        if (response.ok && body.run) setRun((current) => current?.id === runId ? body.run! : current);
      } catch {
        // EventSource will reconnect; the next status snapshot retries the detail refresh.
      }
    }

    source.addEventListener("run.event", (message) => {
      const event = JSON.parse((message as MessageEvent<string>).data) as RunEvent;
      setRun((current) => {
        if (!current || current.id !== runId || current.events.some((item) => item.id === event.id)) return current;
        return { ...current, events: [...current.events, event].sort((left, right) => left.sequence - right.sequence) };
      });
      if (event.type === "approval.requested") void refresh();
    });
    source.addEventListener("run.status", (message) => {
      const snapshot = JSON.parse((message as MessageEvent<string>).data) as { status: RunStatus };
      setRun((current) => current?.id === runId ? { ...current, status: snapshot.status } : current);
      if (["waiting_approval", "completed", "failed", "cancelled"].includes(snapshot.status)) {
        source.close();
        void refresh();
      }
    });

    return () => source.close();
  }, [activeRunId, activeRunStatus]);

  async function startRun() {
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/runs", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ projectId: project.id, workflowId: project.workflows[0]?.id, input: runInput, mode: "sandbox" }),
      });
      const body = await response.json() as { run?: RunDetail; error?: string };
      if (!response.ok || !body.run) throw new Error(body.error ?? dictionary.common.errors.generic);
      setRun(body.run);
      setTab("runs");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : dictionary.common.errors.generic);
    } finally {
      setBusy(false);
    }
  }

  async function decide(decision: "approved" | "rejected") {
    if (!pendingApproval) return;
    setBusy(true);
    try {
      const response = await fetch(`/api/approvals/${pendingApproval.id}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          decision,
          note: decision === "approved"
            ? dictionary.approvals.actions.acceptanceNote
            : dictionary.approvals.actions.rejectionNote,
        }),
      });
      const body = await response.json() as { run?: RunDetail; error?: string };
      if (!response.ok || !body.run) throw new Error(body.error ?? dictionary.common.errors.generic);
      setRun(body.run);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : dictionary.common.errors.generic);
    } finally {
      setBusy(false);
    }
  }

  function moveTab(event: KeyboardEvent<HTMLButtonElement>, currentTab: (typeof tabs)[number]) {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const currentIndex = tabs.indexOf(currentTab);
    const nextIndex = event.key === "Home"
      ? 0
      : event.key === "End"
        ? tabs.length - 1
        : event.key === "ArrowRight"
          ? (currentIndex + 1) % tabs.length
          : (currentIndex - 1 + tabs.length) % tabs.length;
    const nextTab = tabs[nextIndex];
    setTab(nextTab);
    window.requestAnimationFrame(() => document.getElementById(`project-tab-${nextTab}`)?.focus());
  }

  return (
    <div className="app-content">
      <section className="project-hero">
        <div className="project-title-row">
          <span className="project-title-icon" aria-hidden="true"><Sparkles size={23} /></span>
          <div className="project-title"><div style={{ display: "flex", alignItems: "center", gap: 9 }}><h1>{project.name}</h1><span className="status-pill status-success"><span />{projectStageLabel(project.stage, dictionary)}</span></div><p>{project.summary}</p></div>
        </div>
        <div className="page-actions"><button type="button" className="button button-acid button-small" onClick={() => setTab("runs")}><Play size={15} aria-hidden="true" />{dictionary.runs.header.startRun}</button></div>
      </section>

      <div className="tab-bar" role="tablist">
        {tabs.map((item) => <button id={`project-tab-${item}`} type="button" role="tab" aria-selected={tab === item} tabIndex={tab === item ? 0 : -1} className={tab === item ? "is-active" : ""} key={item} onClick={() => setTab(item)} onKeyDown={(event) => moveTab(event, item)}>{dictionary.project.tabs[item]}</button>)}
      </div>

      {tab === "overview" ? (
        <div className="dashboard-grid">
          <div style={{ display: "grid", gap: 18 }}>
            <section className="panel"><div className="panel-header"><h2>{dictionary.project.overview.objective}</h2></div><div className="panel-body"><p style={{ margin: 0, fontSize: "1.08rem", lineHeight: 1.55 }}>{project.objective}</p></div></section>
            <section className="panel"><div className="panel-header"><h2>{dictionary.project.overview.team}</h2><span className="mono" style={{ fontSize: ".62rem" }}>{project.agents.length} {dictionary.dashboard.projects.agents}</span></div><div className="panel-body"><div className="agent-roster">{project.agents.map((agent) => <div className="agent-card" key={agent.id}><div className="agent-card-head"><span className="agent-color" style={{ "--agent-color": agent.color } as React.CSSProperties}>{agent.name.slice(0, 1)}</span><div><strong>{agent.name}</strong><small>{agent.role}</small></div></div><p>{agent.goal}</p><small>{dictionary.builder.plan.requestedCapabilities}</small><div className="tag-list">{agent.tools.slice(0, 3).map((tool) => <span className="tag mono" key={tool}>{tool}</span>)}</div></div>)}</div></div></section>
          </div>
          <aside style={{ display: "grid", alignContent: "start", gap: 18 }}>
            <section className="panel"><div className="panel-header"><h2>{dictionary.project.overview.progress}</h2></div><div className="panel-body"><div className="activity-list"><div className="activity-item"><span className="activity-icon"><Activity size={13} /></span><div><p>{projectStageLabel(project.stage, dictionary)}</p><small>{dictionary.project.header.stage}</small></div></div></div></div></section>
            <section className="panel"><div className="panel-header"><h2>{dictionary.project.overview.nextStep}</h2></div><div className="panel-body"><p style={{ fontSize: ".72rem", color: "#6b6e67" }}>{dictionary.runs.empty.body}</p><button type="button" className="button button-dark button-small" onClick={() => setTab("runs")}>{dictionary.runs.header.startRun}<ArrowRight size={14} /></button></div></section>
          </aside>
        </div>
      ) : null}

      {tab === "brief" ? (
        <section className="panel"><div className="panel-header"><h2>{dictionary.builder.brief.title}</h2><span className="status-pill status-info"><span />{dictionary.common.status.readyForReview}</span></div><div className="panel-body brief-editor">{project.brief ? <><InfoBlock title={dictionary.builder.brief.outcome} body={project.brief.problem} /><InfoBlock title={dictionary.builder.brief.successMetrics} items={project.brief.successMetrics} /><InfoBlock title={dictionary.builder.brief.scope} items={project.brief.scope} /><InfoBlock title={dictionary.builder.brief.nonGoals} items={project.brief.nonGoals} /><InfoBlock title={dictionary.builder.brief.autonomy} body={project.brief.approvalPolicy} /></> : <p>{dictionary.common.empty.noData}</p>}</div></section>
      ) : null}

      {tab === "plan" ? (
        <div className="dashboard-grid">
          <section className="panel">
            <div className="panel-header"><h2>{dictionary.builder.plan.workflow}</h2><span className="mono" style={{ fontSize: ".62rem" }}>{workflow ? `v${workflow.version}` : "—"}</span></div>
            <div className="panel-body">
              <div className="workflow-list">{workflow?.definition.steps.map((step, index) => <div className="workflow-step" key={step.id}><span className="workflow-step-index">{index + 1}</span><div><strong>{step.name}</strong><p>{step.description}</p></div><span className={`status-pill ${step.approval === "none" ? "status-info" : "status-warning"}`}><span />{step.approval === "none" ? dictionary.builder.plan.noApprovalRequired : dictionary.common.status.waitingApproval}</span></div>)}</div>
              <h3 style={{ marginTop: 24 }}>{dictionary.builder.brief.acceptanceTests}</h3>
              {acceptanceTests.length ? <div className="workflow-list">{acceptanceTests.map((test, index) => <div className="workflow-step" key={`${index}-${test}`}><span className="workflow-step-index">{index + 1}</span><div><strong>{test}</strong><p>{dictionary.builder.test.executionNotice}</p></div><span className="status-pill"><span />{dictionary.builder.test.planned}</span></div>)}</div> : <p>{dictionary.common.empty.noData}</p>}
            </div>
          </section>
          <aside className="panel"><div className="panel-header"><h2>{dictionary.builder.plan.summary}</h2></div><div className="panel-body"><div className="summary-row"><span>{dictionary.builder.deploy.trigger}</span><strong>{workflow ? workflowTriggerLabel(workflow.definition.trigger, dictionary) : dictionary.common.empty.noData}</strong></div>{workflow ? <p style={{ fontSize: ".68rem", color: "#6b6e67" }}>{dictionary.builder.deploy.triggerNotice}</p> : null}<div className="summary-row"><span>{dictionary.builder.plan.models}</span><strong>{Array.from(new Set(project.agents.map((agent) => agent.model))).join(", ") || dictionary.common.empty.noData}</strong></div><div className="summary-row"><span>{dictionary.builder.plan.agentTeam}</span><strong>{project.agents.length}</strong></div><div className="summary-row"><span>{dictionary.builder.plan.approvalGates}</span><strong>{workflow?.definition.steps.filter((step) => step.approval !== "none").length ?? 0}</strong></div></div></aside>
        </div>
      ) : null}

      {tab === "runs" ? (
        <>
          {!run ? (
            <section className="panel" style={{ maxWidth: 920, margin: "30px auto", padding: 25 }}>
              <div className="empty-state"><span className="empty-state-icon"><Play size={21} /></span><h3>{dictionary.runs.empty.title}</h3><p>{dictionary.runs.empty.body}</p></div>
              <div className="form-group"><label className="field-label" htmlFor="run-input">{dictionary.runs.detail.input}</label><textarea id="run-input" className="textarea-field" value={runInput} onChange={(event) => setRunInput(event.target.value)} /></div>
              {error ? <div className="form-error" role="alert">{error}</div> : null}
              <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 17 }}><button type="button" className="button button-acid" onClick={() => void startRun()} disabled={busy}>{busy ? <LoaderCircle size={16} className="spin" /> : <Play size={16} />}{dictionary.runs.header.startRun}</button></div>
            </section>
          ) : (
            <div className="run-workbench">
              <section className="run-console">
                <div className="console-head"><div><strong>{run.workflowName ?? dictionary.project.overview.workflow}</strong> <span className="mono" style={{ color: "rgba(255,255,255,.45)", fontSize: ".58rem" }}>/{run.id.slice(0, 8)}</span></div></div>
                <div className="run-timeline">{run.events.map((event) => <RunEventItem event={event} dictionary={dictionary} locale={locale} key={event.id} />)}</div>
              </section>
              <aside className="run-side">
                {pendingApproval ? (
                  <div className="approval-detail"><div className="approval-detail-kicker"><AlertTriangle size={15} aria-hidden="true" />{dictionary.approvals.header.pending}</div><h2>{dictionary.approvals.detail.artifactTitle}</h2><p>{dictionary.approvals.detail.artifactBody}</p><div className="approval-preview"><small>{preparedArtifact ? dictionary.approvals.card.artifact : dictionary.approvals.card.requestContext}</small><p>{preparedArtifact ?? run.input}</p></div><div className="approval-details-list"><div><span>{dictionary.approvals.card.risk}</span><strong>{dictionary.common.risk[pendingApproval.risk]}</strong></div></div>{error ? <div className="form-error" role="alert">{error}</div> : null}<div className="approval-action-grid"><button type="button" className="button button-ghost button-small" disabled={busy} onClick={() => void decide("rejected")}><X size={14} aria-hidden="true" />{dictionary.approvals.actions.reject}</button><button type="button" className="button button-acid button-small" disabled={busy} onClick={() => void decide("approved")}><Check size={14} aria-hidden="true" />{dictionary.approvals.actions.approveOnce}</button></div></div>
                ) : (
                  <div className="panel run-summary"><span className={`status-pill ${run.status === "completed" ? "status-success" : "status-info"}`}><span />{dictionary.common.status[statusKey(run.status)]}</span><h3 style={{ marginTop: 16 }}>{dictionary.runs.detail.output}</h3><p style={{ fontSize: ".72rem", color: "#686c64" }}>{run.status === "completed" ? dictionary.runs.eventTypes.completed : dictionary.runs.header.body}</p></div>
                )}
                <div className="panel run-summary"><h3>{dictionary.runs.detail.summary}</h3><div className="summary-row"><span>{dictionary.common.labels.created}</span><strong>{formatDate(run.createdAt, locale)}</strong></div><div className="summary-row"><span>{dictionary.common.labels.duration}</span><strong>{formatDuration(run.startedAt, run.completedAt)}</strong></div><div className="summary-row"><span>{dictionary.common.labels.runtime}</span><strong>{run.runtimeKind ?? dictionary.common.labels.none}</strong></div><div className="summary-row"><span>{dictionary.runs.detail.modelUsage}</span><strong>{modelTokens === null ? "—" : new Intl.NumberFormat(locale).format(modelTokens)}</strong></div><div className="summary-row"><span>{dictionary.runs.detail.toolCalls}</span><strong>{new Intl.NumberFormat(locale).format(toolCalls)}</strong></div><div className="summary-row"><span>{dictionary.common.labels.environment}</span><strong>{run.mode === "safe" || run.mode === "sandbox" ? dictionary.common.labels.sandbox : run.mode === "live" ? dictionary.common.status.live : run.mode}</strong></div></div>
                <button type="button" className="button button-dark" onClick={() => { setRun(null); setRunInput(project.objective); }}>{dictionary.runs.header.startRun}<ArrowRight size={14} /></button>
              </aside>
            </div>
          )}
        </>
      ) : null}

      {tab === "versions" ? <section className="panel"><div className="panel-header"><h2>{dictionary.project.versions.title}</h2></div><div className="panel-body">{project.workflows.length ? <div className="activity-list">{project.workflows.map((workflow, index) => <div className="activity-item" key={workflow.id}><span className="activity-icon" aria-hidden="true"><GitBranch size={13} /></span><div><p>v{workflow.version} · {workflow.name}</p><small>{index === 0 ? dictionary.project.versions.current : dictionary.project.versions.changes} · {formatDate(workflow.updatedAt, locale)}</small></div></div>)}</div> : <p>{dictionary.project.versions.noVersions}</p>}</div></section> : null}
    </div>
  );
}

function RunEventItem({ event, dictionary, locale }: { event: RunEvent; dictionary: Dictionary; locale: Locale }) {
  const Icon = event.type.includes("approval") ? ShieldCheck : event.type.includes("tool") ? Code2 : event.type.includes("artifact") ? FileCheck2 : event.type.includes("completed") ? CheckCircle2 : event.type.includes("started") ? Activity : Bot;
  const label = runEventLabel(event.type, dictionary);
  const source = event.source.startsWith("OmniAgent") ? "OmniAgent" : event.source;
  return <div className="run-event"><span className="event-node" aria-hidden="true"><Icon size={12} /></span><div className="event-content"><strong>{source} · {label}</strong>{label === event.type ? <p>{event.message}</p> : null}{Object.keys(event.payload).length ? <code>{JSON.stringify(event.payload)}</code> : null}</div><time className="event-time" dateTime={event.createdAt}>{formatTime(event.createdAt, locale)}</time></div>;
}

function InfoBlock({ title, body, items }: { title: string; body?: string; items?: string[] }) {
  return <div className="brief-section"><div className="brief-section-head"><h3>{title}</h3></div>{body ? <p>{body}</p> : null}{items ? <div className="tag-list">{items.map((item) => <span className="tag" key={item}>{item}</span>)}</div> : null}</div>;
}

function statusKey(status: RunStatus): "queued" | "planning" | "building" | "waitingApproval" | "completed" | "failed" | "cancelled" {
  if (status === "waiting_approval") return "waitingApproval";
  if (status === "running") return "building";
  if (status === "queued" || status === "planning" || status === "completed" || status === "failed" || status === "cancelled") return status;
  return "cancelled";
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

function workflowTriggerLabel(trigger: "manual" | "schedule" | "webhook", dictionary: Dictionary) {
  if (trigger === "schedule") return dictionary.builder.deploy.schedulePlanned;
  if (trigger === "webhook") return dictionary.builder.deploy.webhookPlanned;
  return dictionary.builder.deploy.manual;
}

function runEventLabel(type: string, dictionary: Dictionary) {
  const labels: Record<string, string> = {
    "run.queued": dictionary.common.status.queued,
    "run.running": dictionary.runs.eventTypes.started,
    "run.completed": dictionary.runs.eventTypes.completed,
    "run.failed": dictionary.runs.eventTypes.error,
    "worker.claimed": dictionary.runs.eventTypes.planning,
    "worker.reclaimed": dictionary.runs.eventTypes.planning,
    "approval.requested": dictionary.runs.eventTypes.approvalRequested,
    "approval.resolved": dictionary.runs.eventTypes.approvalResolved,
  };
  return labels[type] ?? type;
}

function formatDate(value: string, locale: Locale) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : new Intl.DateTimeFormat(locale, { dateStyle: "medium" }).format(date);
}

function formatTime(value: string, locale: Locale) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit" }).format(date);
}

function formatDuration(startedAt: string | null, completedAt: string | null) {
  if (!startedAt || !completedAt) return "—";
  const milliseconds = new Date(completedAt).getTime() - new Date(startedAt).getTime();
  if (!Number.isFinite(milliseconds) || milliseconds < 0) return "—";
  const totalSeconds = Math.round(milliseconds / 1_000);
  const hours = Math.floor(totalSeconds / 3_600);
  const minutes = Math.floor((totalSeconds % 3_600) / 60);
  const seconds = totalSeconds % 60;
  return hours > 0
    ? [hours, minutes, seconds].map((value) => String(value).padStart(2, "0")).join(":")
    : [minutes, seconds].map((value) => String(value).padStart(2, "0")).join(":");
}
