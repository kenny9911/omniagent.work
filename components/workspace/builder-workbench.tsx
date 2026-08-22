"use client";

import {
  ArrowLeft,
  ArrowRight,
  Bot,
  Check,
  LoaderCircle,
  MessageSquareText,
  ShieldCheck,
  Sparkles,
  WandSparkles,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { Locale } from "@/lib/i18n/config";
import type { Dictionary } from "@/lib/i18n/dictionaries";
import type { Blueprint } from "@/lib/services/blueprint";

const COLORS = ["#D7FF57", "#89DCFF", "#FF8767", "#FFC857", "#B7A4FF", "#83E1B3"];

interface CreatedProject {
  id: string;
  workflowId: string | null;
}

export function BuilderWorkbench({
  locale,
  dictionary,
  initialGoal,
}: {
  locale: Locale;
  dictionary: Dictionary;
  initialGoal: string;
}) {
  const router = useRouter();
  const [stage, setStage] = useState(0);
  const [goal, setGoal] = useState(initialGoal);
  const [context, setContext] = useState("");
  const [trigger, setTrigger] = useState(dictionary.builder.deploy.manual);
  const [systemsText, setSystemsText] = useState("");
  const [approvalBoundary, setApprovalBoundary] = useState(dictionary.marketing.governance.approvalsBody);
  const [blueprint, setBlueprint] = useState<Blueprint | null>(null);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [createdProject, setCreatedProject] = useState<CreatedProject | null>(null);
  const [deploymentTrigger, setDeploymentTrigger] = useState<"manual" | "schedule" | "webhook">("manual");

  const labels = dictionary.builder.stageLabels;
  const stages = [labels.describe, labels.clarify, labels.brief, labels.plan, labels.build, labels.test, labels.deploy];

  async function makeBlueprint() {
    if (goal.trim().length < 15) {
      setError(dictionary.common.errors.validation);
      return;
    }
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/blueprints/generate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          objective: goal,
          businessContext: context,
          trigger,
          systems: systemsText.split(/[,，、]/).map((item) => item.trim()).filter(Boolean),
          approvalBoundary,
          locale,
        }),
      });
      const body = await response.json() as { blueprint?: Blueprint; error?: string };
      if (!response.ok || !body.blueprint) throw new Error(body.error ?? dictionary.common.errors.generic);
      setBlueprint(body.blueprint);
      setDeploymentTrigger(body.blueprint.workflow.trigger);
      setAnswers(Object.fromEntries(body.blueprint.questions.map((question) => [question.id, question.defaultAnswer])));
      setStage(1);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : dictionary.common.errors.generic);
    } finally {
      setLoading(false);
    }
  }

  async function createProjectAndQueueRun() {
    if (!blueprint) return;
    setLoading(true);
    setError("");
    const agentIds = blueprint.agents.map((_, index) => `agent_${index + 1}`);
    try {
      let project = createdProject;
      if (!project) {
        const response = await fetch("/api/projects", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            name: blueprint.title,
            summary: blueprint.summary,
            objective: goal,
            stage: "ready",
            brief: blueprint.brief,
            agents: blueprint.agents.map((agent, index) => ({ ...agent, id: agentIds[index], position: index })),
            workflow: {
              name: blueprint.workflow.name,
              status: "active",
              version: 1,
              trigger: deploymentTrigger,
              acceptanceTests: blueprint.acceptanceTests,
              steps: blueprint.workflow.steps.map((step) => ({
                id: step.id,
                name: step.name,
                description: step.description,
                agentId: agentIds[step.agentIndex],
                needs: step.needs,
                approval: step.approval,
                output: step.output,
              })),
            },
          }),
        });
        const body = await response.json() as {
          project?: { id: string; workflows: Array<{ id: string }> };
          error?: string;
          issues?: Array<{ path: Array<string | number>; message: string }>;
        };
        if (!response.ok || !body.project) {
          const issue = body.issues?.[0];
          throw new Error(issue ? `${issue.path.join(".")}: ${issue.message}` : body.error ?? dictionary.common.errors.generic);
        }
        project = { id: body.project.id, workflowId: body.project.workflows[0]?.id ?? null };
        setCreatedProject(project);
      }

      const runResponse = await fetch("/api/runs", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          projectId: project.id,
          workflowId: project.workflowId,
          input: goal,
          mode: "sandbox",
        }),
      });
      const runBody = await runResponse.json() as { run?: { id: string }; error?: string };
      if (!runResponse.ok || !runBody.run) throw new Error(runBody.error ?? dictionary.common.errors.generic);
      router.push(`/${locale}/app/projects/${project.id}`);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : dictionary.common.errors.generic);
    } finally {
      setLoading(false);
    }
  }

  function advance() {
    if (stage === 0) void makeBlueprint();
    else {
      if (stage === 1) {
        setBlueprint((current) => {
          if (!current) return current;
          const questionPrefixes = current.questions.map((question) => `${question.question}:`);
          const existing = current.brief.assumptions.filter((item) => !questionPrefixes.some((prefix) => item.startsWith(prefix)));
          const decisions = current.questions.map((question) => `${question.question}: ${answers[question.id] || question.defaultAnswer}`);
          return { ...current, brief: { ...current.brief, assumptions: [...existing, ...decisions] } };
        });
      }
      setStage((value) => Math.min(6, value + 1));
    }
  }

  return (
    <div className="builder-layout">
      <aside className="builder-stage-rail">
        <h2>{blueprint?.title ?? dictionary.builder.shared.untitledProject}</h2>
        <div className="stage-list">
          {stages.map((label, index) => (
            <button
              type="button"
              key={label}
              className={`stage-button ${stage === index ? "is-active" : ""} ${stage > index ? "is-complete" : ""}`}
              onClick={() => { if (index <= stage) setStage(index); }}
              disabled={index > stage}
              aria-current={stage === index ? "step" : undefined}
            >
              <span className="stage-index">{stage > index ? <Check size={12} aria-hidden="true" /> : index + 1}</span>
              <span>{label}</span>
            </button>
          ))}
        </div>
        <div className="builder-stage-foot"><ShieldCheck size={14} /> {dictionary.marketing.hero.support}</div>
      </aside>

      <section className="builder-main">
        {stage === 0 ? (
          <>
            <BuilderHeading eyebrow={dictionary.builder.describe.eyebrow} title={dictionary.builder.describe.title} body={dictionary.builder.describe.body} />
            <div className="builder-card">
              <div className="form-group">
                <label className="field-label" htmlFor="builder-goal">{dictionary.builder.describe.promptLabel}<small>{dictionary.common.labels.required}</small></label>
                <textarea id="builder-goal" className="textarea-field" value={goal} onChange={(event) => setGoal(event.target.value)} placeholder={dictionary.builder.describe.promptPlaceholder} />
                <div className="suggestion-row">
                  {[dictionary.builder.describe.exampleOne, dictionary.builder.describe.exampleTwo, dictionary.builder.describe.exampleThree].map((item) => <button type="button" className="example-chip" key={item} onClick={() => setGoal(item)}>{item}</button>)}
                </div>
              </div>
              <div className="form-group">
                <label className="field-label" htmlFor="builder-context">{dictionary.builder.describe.addContext}<small>{dictionary.common.labels.optional}</small></label>
                <textarea id="builder-context" className="textarea-field" value={context} onChange={(event) => setContext(event.target.value)} placeholder={dictionary.dashboard.composer.safety} style={{ minHeight: 92 }} />
              </div>
              <div className="form-grid">
                <div className="form-group"><label className="field-label" htmlFor="builder-trigger">{dictionary.builder.brief.triggerInputs}</label><input id="builder-trigger" className="text-field" value={trigger} onChange={(event) => setTrigger(event.target.value)} /></div>
                <div className="form-group"><label className="field-label" htmlFor="builder-systems">{dictionary.builder.brief.integrations}<small>{dictionary.common.labels.optional}</small></label><input id="builder-systems" className="text-field" value={systemsText} onChange={(event) => setSystemsText(event.target.value)} placeholder="HubSpot, Slack, GitHub" /></div>
              </div>
              <div className="form-group"><label className="field-label" htmlFor="builder-boundary">{dictionary.builder.brief.autonomy}</label><input id="builder-boundary" className="text-field" value={approvalBoundary} onChange={(event) => setApprovalBoundary(event.target.value)} /></div>
              {error ? <div className="form-error" role="alert">{error}</div> : null}
            </div>
          </>
        ) : null}

        {stage === 1 && blueprint ? (
          <>
            <BuilderHeading eyebrow={dictionary.builder.clarify.eyebrow} title={dictionary.builder.clarify.title} body={dictionary.builder.clarify.body} />
            <div className="builder-card">
              {blueprint.questions.map((question, index) => (
                <div className="form-group" key={question.id}>
                  <label className="field-label" htmlFor={`question-${question.id}`}><span>{index + 1}. {question.question}</span><small>{question.why}</small></label>
                  <textarea id={`question-${question.id}`} className="textarea-field" style={{ minHeight: 84 }} maxLength={1_400} value={answers[question.id] ?? ""} onChange={(event) => setAnswers((current) => ({ ...current, [question.id]: event.target.value }))} />
                  <button type="button" className="example-chip" onClick={() => setAnswers((current) => ({ ...current, [question.id]: question.defaultAnswer }))}>{dictionary.builder.clarify.recommend}</button>
                </div>
              ))}
              <div className="readiness-list">
                {[dictionary.builder.clarify.known, dictionary.builder.brief.successMetrics, dictionary.builder.brief.autonomy].map((item) => <div className="readiness-item is-ready" key={item}><span className="readiness-check" aria-hidden="true"><Check size={11} /></span>{item}</div>)}
              </div>
            </div>
          </>
        ) : null}

        {stage === 2 && blueprint ? (
          <>
            <BuilderHeading eyebrow={dictionary.builder.brief.eyebrow} title={dictionary.builder.brief.title} body={dictionary.builder.brief.body} />
            <div className="builder-card brief-editor">
              <BriefSection title={dictionary.builder.brief.userStory} body={blueprint.userStory} />
              <BriefSection title={dictionary.builder.brief.outcome} body={blueprint.brief.problem} />
              <BriefSection title={dictionary.builder.brief.successMetrics} items={blueprint.brief.successMetrics} />
              <BriefSection title={dictionary.builder.brief.scope} items={blueprint.brief.scope} />
              <BriefSection title={dictionary.builder.brief.nonGoals} items={blueprint.brief.nonGoals} />
              <BriefSection title={dictionary.builder.brief.autonomy} body={blueprint.brief.approvalPolicy} />
              <BriefSection title={dictionary.builder.brief.assumptions} items={blueprint.brief.assumptions} />
            </div>
          </>
        ) : null}

        {stage === 3 && blueprint ? (
          <>
            <BuilderHeading eyebrow={dictionary.builder.plan.eyebrow} title={dictionary.builder.plan.title} body={dictionary.builder.plan.body} />
            <div className="builder-card">
              <h3>{dictionary.builder.plan.agentTeam}</h3>
              <div className="agent-roster">
                {blueprint.agents.map((agent, index) => (
                  <div className="agent-card" key={agent.name}>
                    <div className="agent-card-head"><span className="agent-color" style={{ "--agent-color": agent.color || COLORS[index] } as React.CSSProperties}>{agent.name.slice(0, 1)}</span><div><strong>{agent.name}</strong><small>{agent.role}</small></div></div>
                    <p>{agent.goal}</p><small>{dictionary.builder.plan.requestedCapabilities}</small><div className="tag-list">{agent.tools.slice(0, 3).map((tool) => <span className="tag mono" key={tool}>{tool}</span>)}</div>
                  </div>
                ))}
              </div>
              <h3>{dictionary.builder.plan.workflow}</h3>
              <div className="workflow-list">
                {blueprint.workflow.steps.map((step, index) => (
                  <div className="workflow-step" key={step.id}>
                    <span className="workflow-step-index">{index + 1}</span><div><strong>{step.name}</strong><p>{step.description}</p></div>
                    <span className={`status-pill ${step.approval === "none" ? "status-info" : "status-warning"}`}><span />{step.approval === "none" ? dictionary.builder.plan.noApprovalRequired : dictionary.common.status.waitingApproval}</span>
                  </div>
                ))}
              </div>
            </div>
          </>
        ) : null}

        {stage === 4 && blueprint ? (
          <>
            <BuilderHeading eyebrow={dictionary.builder.build.eyebrow} title={dictionary.builder.build.title} body={dictionary.builder.build.body} />
            <div className="builder-card">
              <div className="metric-strip" style={{ marginTop: 0 }}>
                <div className="metric-cell"><small>{dictionary.builder.build.agents}</small><strong>{blueprint.agents.length}</strong><span>{dictionary.builder.build.definitionReady}</span></div>
                <div className="metric-cell"><small>{dictionary.builder.build.workflowSteps}</small><strong>{blueprint.workflow.steps.length}</strong><span>{dictionary.builder.build.definitionReady}</span></div>
                <div className="metric-cell"><small>{dictionary.builder.build.tests}</small><strong>{blueprint.acceptanceTests.length}</strong><span>{dictionary.builder.test.planned}</span></div>
                <div className="metric-cell"><small>{dictionary.builder.plan.approvalGates}</small><strong>{blueprint.workflow.steps.filter((step) => step.approval !== "none").length}</strong><span>{dictionary.builder.build.definitionReady}</span></div>
              </div>
              <div className="workflow-list">
                {blueprint.workflow.steps.map((step, index) => <div className="workflow-step" key={step.id}><span className="workflow-step-index">{index + 1}</span><div><strong>{step.name}</strong><p>{step.description}</p></div><span className="status-pill status-info"><span />{dictionary.builder.build.definitionReady}</span></div>)}
              </div>
              <div className="form-success" role="status"><Check size={15} aria-hidden="true" /> {dictionary.builder.build.executionPending}</div>
            </div>
          </>
        ) : null}

        {stage === 5 && blueprint ? (
          <>
            <BuilderHeading eyebrow={dictionary.builder.test.eyebrow} title={dictionary.builder.test.title} body={dictionary.builder.test.body} />
            <div className="builder-card">
              <div className="metric-strip" style={{ marginTop: 0 }}><div className="metric-cell"><small>{dictionary.builder.test.cases}</small><strong>{blueprint.acceptanceTests.length}</strong><span>{dictionary.builder.test.planned}</span></div><div className="metric-cell"><small>{dictionary.builder.test.executed}</small><strong>—</strong><span>{dictionary.builder.test.notRun}</span></div><div className="metric-cell"><small>{dictionary.builder.test.result}</small><strong>—</strong><span>{dictionary.builder.test.notRun}</span></div><div className="metric-cell"><small>{dictionary.common.labels.duration}</small><strong>—</strong><span>{dictionary.builder.test.notRun}</span></div></div>
              <div className="workflow-list">{blueprint.acceptanceTests.map((test, index) => <div className="workflow-step" key={test}><span className="workflow-step-index">{index + 1}</span><div><strong>{test}</strong><p>{dictionary.builder.test.executionNotice}</p></div><span className="status-pill"><span />{dictionary.builder.test.notRun}</span></div>)}</div>
            </div>
          </>
        ) : null}

        {stage === 6 && blueprint ? (
          <>
            <BuilderHeading eyebrow={dictionary.builder.deploy.eyebrow} title={dictionary.builder.deploy.title} body={dictionary.builder.deploy.body} />
            <div className="builder-card">
              <div className="form-grid">
                <div className="form-group"><span className="field-label">{dictionary.builder.deploy.environment}</span><div className="summary-row"><span>{dictionary.builder.deploy.sandboxOnly}</span><strong>{dictionary.common.labels.sandbox}</strong></div></div>
                <div className="form-group">
                  <label className="field-label" htmlFor="deploy-trigger">{dictionary.builder.deploy.trigger}</label>
                  <select id="deploy-trigger" className="select-field" value={deploymentTrigger} disabled={Boolean(createdProject)} aria-describedby="deploy-trigger-notice" onChange={(event) => setDeploymentTrigger(event.target.value as "manual" | "schedule" | "webhook")}>
                    <option value="manual">{dictionary.builder.deploy.manual}</option>
                    <option value="schedule" disabled>{dictionary.builder.deploy.schedulePlanned}</option>
                    <option value="webhook" disabled>{dictionary.builder.deploy.webhookPlanned}</option>
                  </select>
                  <small id="deploy-trigger-notice">{dictionary.builder.deploy.triggerNotice}</small>
                </div>
              </div>
              <div className="approval-detail" style={{ marginTop: 22, boxShadow: "none" }}><div className="approval-detail-kicker"><ShieldCheck size={15} />{dictionary.builder.deploy.approvalPolicy}</div><h2>{blueprint.brief.approvalPolicy}</h2><p>{dictionary.builder.deploy.liveWarning}</p></div>
              {error ? <div className="form-error" role="alert">{error}</div> : null}
              {createdProject ? <div className="form-success" role="status"><Check size={15} aria-hidden="true" />{dictionary.builder.deploy.projectReady}</div> : null}
            </div>
          </>
        ) : null}

        <div className="builder-actions">
          <button type="button" className="button button-ghost" disabled={stage === 0 || loading} onClick={() => setStage((value) => Math.max(0, value - 1))}><ArrowLeft size={15} />{dictionary.common.actions.back}</button>
          <div className="builder-actions-right">
            {stage < 6 ? (
              <button type="button" className="button button-dark" onClick={advance} disabled={loading}>
                {loading ? <LoaderCircle size={16} className="spin" /> : stage === 0 ? <WandSparkles size={16} /> : stage === 3 ? <Check size={16} /> : <ArrowRight size={16} />}
                {stage === 0 ? dictionary.builder.describe.submit : stage === 2 ? dictionary.builder.brief.approve : stage === 3 ? dictionary.builder.plan.approveAndBuild : stage === 5 ? dictionary.builder.test.reviewPlan : dictionary.common.actions.continue}
              </button>
            ) : (
              <button type="button" className="button button-acid" onClick={() => void createProjectAndQueueRun()} disabled={loading}>{loading ? <LoaderCircle size={16} className="spin" /> : <Sparkles size={16} />}{createdProject ? dictionary.builder.deploy.retryQueueSandbox : dictionary.builder.deploy.queueSandbox}</button>
            )}
          </div>
        </div>
      </section>

      <aside className="builder-assistant">
        <div className="assistant-head"><div className="assistant-identity"><span className="assistant-orb"><Bot size={16} /></span><div><strong>{dictionary.builder.shared.assistant}</strong><small>{dictionary.builder.shared.readiness}</small></div></div><MessageSquareText size={16} /></div>
        <div className="assistant-thread">
          <div className="assistant-message"><small>{dictionary.builder.shared.assistant}</small><p>{stage === 0 ? dictionary.builder.describe.body : stage === 1 ? dictionary.builder.clarify.body : stage === 2 ? dictionary.builder.brief.body : stage === 3 ? dictionary.builder.plan.body : stage === 4 ? dictionary.builder.build.body : stage === 5 ? dictionary.builder.test.body : dictionary.builder.deploy.body}</p></div>
          {goal ? <div className="assistant-message is-user"><p>{goal}</p></div> : null}
          {blueprint ? <div className="assistant-message"><small>{blueprint.model}</small><p>{blueprint.summary}</p></div> : null}
          {stage === 3 && blueprint ? <div className="assistant-message"><small>{dictionary.builder.plan.costEstimate}</small><p>{blueprint.estimatedRun.latency} · {blueprint.estimatedRun.cost}</p></div> : null}
        </div>
      </aside>
    </div>
  );
}

function BuilderHeading({ eyebrow, title, body }: { eyebrow: string; title: string; body: string }) {
  return <header className="builder-main-head"><p className="eyebrow">{eyebrow}</p><h1>{title}</h1><p>{body}</p></header>;
}

function BriefSection({ title, body, items }: { title: string; body?: string; items?: string[] }) {
  return (
    <div className="brief-section">
      <div className="brief-section-head"><h3>{title}</h3></div>
      {body ? <p>{body}</p> : null}
      {items ? <div className="tag-list">{items.map((item) => <span className="tag" key={item}>{item}</span>)}</div> : null}
    </div>
  );
}
