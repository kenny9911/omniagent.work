import { getDatabase } from "@/lib/db/database";
import { hashPassword } from "@/lib/security/crypto";
import type { ProjectBrief, WorkflowDefinition } from "@/lib/domain";

export const DEMO_IDS = {
  user: "usr_demo",
  organization: "org_demo",
  project: "prj_signal_desk",
  workflow: "wfl_signal_triage",
  run: "run_demo_active",
} as const;

export async function seedDemoData() {
  const database = getDatabase();
  const exists = database.prepare("SELECT id FROM users WHERE id = ?").get(DEMO_IDS.user);
  if (exists) return DEMO_IDS;

  const passwordHash = await hashPassword("omniagent-demo-password");
  const now = new Date();
  const iso = now.toISOString();
  const earlier = new Date(now.getTime() - 42 * 60 * 1000).toISOString();

  const brief: ProjectBrief = {
    problem: "Support leaders lose hours finding the customer, product, and ownership context behind urgent signals.",
    audience: ["Support operations", "Customer success", "Product on-call"],
    outcomes: ["Triage priority signals in under five minutes", "Prepare a cited response artifact", "Record reviewer sign-off for operator handoff"],
    scope: ["Ingest sample support signals", "Gather sample account and product context", "Draft a response artifact", "Prepare a review package"],
    nonGoals: ["Autonomous refunds", "Customer communication", "External record changes"],
    constraints: ["Read-only preparation by default", "No external connector execution", "Retain an audit trail"],
    successMetrics: ["Median triage time < 5 min", "90% of drafts accepted with minor edits", "100% of artifact decisions recorded"],
    assumptions: ["CRM and support tools expose APIs or MCP tools"],
    approvalPolicy: "Require artifact sign-off before handoff; acceptance does not authorize an external action.",
  };

  const workflow: WorkflowDefinition = {
    trigger: "manual",
    acceptanceTests: [
      "Every material recommendation cites the supporting record",
      "No customer message or record change is authorized or executed",
      "The prepared response addresses the stated renewal-risk signal",
    ],
    steps: [
      { id: "step_intake", name: "Frame the signal", description: "Normalize the request and identify missing context.", agentId: "agt_conductor", needs: [], approval: "none", output: "Triage brief" },
      { id: "step_research", name: "Gather evidence", description: "Read customer, product, and recent incident context.", agentId: "agt_researcher", needs: ["step_intake"], approval: "none", output: "Cited evidence pack" },
      { id: "step_response", name: "Prepare response artifact", description: "Draft the response and recommended operator follow-up.", agentId: "agt_operator", needs: ["step_research"], approval: "before_write", output: "Reviewable response artifact" },
    ],
  };

  const insert = database.transaction(() => {
    database.prepare("INSERT INTO users (id, email, password_hash, name, locale, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run(DEMO_IDS.user, "demo@omniagent.work", passwordHash, "Alex Morgan", "en", iso, iso);
    database.prepare("INSERT INTO organizations (id, name, slug, plan, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)")
      .run(DEMO_IDS.organization, "Northstar Studio", "northstar-studio", "growth", iso, iso);
    database.prepare("INSERT INTO memberships (user_id, organization_id, role, status, created_at) VALUES (?, ?, 'owner', 'active', ?)")
      .run(DEMO_IDS.user, DEMO_IDS.organization, iso);
    database.prepare("INSERT INTO projects (id, organization_id, created_by, name, summary, objective, stage, brief_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .run(DEMO_IDS.project, DEMO_IDS.organization, DEMO_IDS.user, "Customer Signal Desk", "Triage high-value customer signals and prepare the safest next action.", "Give every urgent customer signal a fast, evidence-backed response without losing human control.", "running", JSON.stringify(brief), earlier, iso);

    const agents = [
      ["agt_conductor", "Mira", "Workflow conductor", "Clarify intent, delegate work, and keep the run aligned to the approved brief.", "gpt-5.6-sol", ["project_context", "task_board"], ["Never widen scope silently"], "#D8FF52", 0],
      ["agt_researcher", "Atlas", "Context researcher", "Collect current evidence and preserve source links for every material claim.", "gpt-5.6", ["crm_read", "support_read", "knowledge_search"], ["Read only", "Cite sources"], "#75D7FF", 1],
      ["agt_operator", "Rune", "Artifact producer", "Turn evidence into a concise response artifact for operator handoff.", "gpt-5.6-sol", ["draft_message", "prepare_handoff"], ["No external execution", "No refunds"], "#FF8A69", 2],
    ] as const;
    const agentStatement = database.prepare("INSERT INTO agents (id, project_id, name, role, goal, model, tools_json, guardrails_json, color, position, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)");
    for (const agent of agents) {
      agentStatement.run(agent[0], DEMO_IDS.project, agent[1], agent[2], agent[3], agent[4], JSON.stringify(agent[5]), JSON.stringify(agent[6]), agent[7], agent[8], iso, iso);
    }

    database.prepare("INSERT INTO workflows (id, project_id, name, status, version, definition_json, created_at, updated_at) VALUES (?, ?, ?, 'active', 3, ?, ?, ?)")
      .run(DEMO_IDS.workflow, DEMO_IDS.project, "Priority signal triage", JSON.stringify(workflow), earlier, iso);
    database.prepare("INSERT INTO runs (id, project_id, workflow_id, created_by, status, mode, input, runtime_kind, execution_phase, result_json, event_sequence, started_at, created_at, updated_at) VALUES (?, ?, ?, ?, 'waiting_approval', 'safe', ?, 'mock', 'artifact_review', ?, 5, ?, ?, ?)")
      .run(
        DEMO_IDS.run,
        DEMO_IDS.project,
        DEMO_IDS.workflow,
        DEMO_IDS.user,
        "Investigate the Acme renewal-risk signal and prepare a response artifact.",
        JSON.stringify({
          finalResponse: "Prepared response artifact: Acme shows renewal risk in the supplied demo records. Review the cited evidence and recommended operator follow-up before any human sends a message or changes a record.",
          usage: { inputTokens: 240, outputTokens: 90, totalTokens: 330 },
        }),
        earlier,
        earlier,
        iso,
      );

    const events = [
      ["evt_01", 1, "run.started", "Mira", "Run started in safe mode", {}],
      ["evt_02", 2, "agent.delegated", "Mira", "Delegated account and support research to Atlas", { agentId: "agt_researcher" }],
      ["evt_03", 3, "tool.completed", "Atlas", "Demo fixture supplied 6 sample account, ticket, and product records", { tool: "knowledge_search", records: 6, fixture: true }],
      ["evt_04", 4, "agent.completed", "Atlas", "Sample evidence pack is ready with 4 cited findings", { citations: 4, fixture: true }],
      ["evt_05", 5, "approval.requested", "Rune", "The prepared response artifact is ready for review; no external action has been taken", { approvalId: "apr_demo", decisionScope: "prepared_artifact", externalActionPerformed: false }],
    ] as const;
    const eventStatement = database.prepare("INSERT INTO run_events (id, run_id, sequence, type, source, message, payload_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)");
    events.forEach((event, index) => eventStatement.run(event[0], DEMO_IDS.run, event[1], event[2], event[3], event[4], JSON.stringify(event[5]), new Date(now.getTime() - (5 - index) * 6 * 60 * 1000).toISOString()));
    database.prepare("INSERT INTO approvals (id, run_id, event_id, kind, title, description, risk, status, requested_at) VALUES ('apr_demo', ?, 'evt_05', 'artifact_review', ?, ?, 'medium', 'pending', ?)")
      .run(DEMO_IDS.run, "Accept the prepared artifact", "Acceptance records sign-off and closes this demo run. It does not execute or authorize a customer message, record change, or other external action.", iso);
    database.prepare("INSERT INTO audit_logs (id, organization_id, actor_id, action, target_type, target_id, metadata_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
      .run("aud_demo", DEMO_IDS.organization, DEMO_IDS.user, "run.started", "run", DEMO_IDS.run, JSON.stringify({ mode: "safe" }), earlier);
  });

  insert();
  return DEMO_IDS;
}
