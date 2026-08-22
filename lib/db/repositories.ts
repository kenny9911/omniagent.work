import "server-only";

import type Database from "better-sqlite3";

import { getDatabase } from "@/lib/db/database";
import { parseJson, stringifyJson } from "@/lib/db/json";
import {
  normalizeWorkflowDefinition,
  type AgentDefinition,
  type OrgRole,
  type ProjectBrief,
  type ProjectStage,
  type ProjectSummary,
  type ProviderKind,
  type RunStatus,
  type WorkflowDefinition,
} from "@/lib/domain";
import { HttpError } from "@/lib/http";
import { createOpaqueToken, encryptSecret, hashToken } from "@/lib/security/crypto";
import type {
  CreateProjectInput,
  MemberInviteInput,
  MemberUpdateInput,
  ProfileUpdateInput,
  ProviderCreateInput,
  ProviderUpdateInput,
  UpdateProjectInput,
} from "@/lib/validation/project";

export interface TenantContext {
  organizationId: string;
  actorId: string;
  role: OrgRole;
  ipAddress?: string | null;
}

type OmniDatabase = ReturnType<typeof getDatabase>;

interface ProjectRow {
  id: string;
  organization_id: string;
  created_by: string;
  name: string;
  summary: string;
  objective: string;
  stage: ProjectStage;
  brief_json: string | null;
  created_at: string;
  updated_at: string;
}

interface ProjectSummaryRow extends ProjectRow {
  agent_count: number;
  workflow_count: number;
  last_run_status: RunStatus | null;
}

interface AgentRow {
  id: string;
  name: string;
  role: string;
  goal: string;
  model: string;
  tools_json: string;
  guardrails_json: string;
  color: string;
  position: number;
  created_at: string;
  updated_at: string;
}

interface WorkflowRow {
  id: string;
  name: string;
  status: string;
  version: number;
  definition_json: string;
  created_at: string;
  updated_at: string;
}

interface RunRow {
  id: string;
  workflow_id: string | null;
  status: RunStatus;
  mode: string;
  input: string;
  started_at: string | null;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
}

interface ProviderRow {
  id: string;
  organization_id: string;
  provider: ProviderKind;
  label: string;
  base_url: string | null;
  api_key_encrypted: string | null;
  default_model: string;
  enabled: number;
  is_default: number;
  created_by: string;
  created_at: string;
  updated_at: string;
}

interface ProfileRow {
  id: string;
  email: string;
  name: string;
  locale: string;
  avatar_url: string | null;
  created_at: string;
  updated_at: string;
  organization_id: string;
  organization_name: string;
  organization_slug: string;
  plan: string;
  role: OrgRole;
}

interface MemberRow {
  id: string;
  email: string;
  name: string;
  locale: string;
  avatar_url: string | null;
  role: OrgRole;
  status: string;
  joined_at: string;
}

interface InvitationRow {
  id: string;
  email: string;
  role: OrgRole;
  expires_at: string;
  accepted_at: string | null;
  invited_by: string;
  inviter_name: string;
  created_at: string;
}

export interface ProjectDetail {
  id: string;
  organizationId: string;
  createdBy: string;
  name: string;
  summary: string;
  objective: string;
  stage: ProjectStage;
  brief: ProjectBrief | null;
  agents: Array<AgentDefinition & { createdAt: string; updatedAt: string }>;
  workflows: Array<{
    id: string;
    name: string;
    status: string;
    version: number;
    definition: WorkflowDefinition;
    createdAt: string;
    updatedAt: string;
  }>;
  recentRuns: Array<{
    id: string;
    workflowId: string | null;
    status: RunStatus;
    mode: string;
    input: string;
    startedAt: string | null;
    completedAt: string | null;
    createdAt: string;
    updatedAt: string;
  }>;
  createdAt: string;
  updatedAt: string;
}

export interface ProviderConfigView {
  id: string;
  provider: ProviderKind;
  label: string;
  baseUrl: string | null;
  defaultModel: string;
  enabled: boolean;
  isDefault: boolean;
  hasApiKey: boolean;
  apiKeyMasked: string | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

function nowIso() {
  return new Date().toISOString();
}

function isOrganizationManager(context: TenantContext) {
  return context.role === "owner" || context.role === "admin";
}

function requireOrganizationManager(context: TenantContext) {
  if (!isOrganizationManager(context)) {
    throw new HttpError(403, "Only organization owners and admins can manage this resource", "INSUFFICIENT_ROLE");
  }
}

function writeAudit(
  database: Database.Database,
  context: TenantContext,
  action: string,
  targetType: string,
  targetId: string | null,
  metadata: Record<string, unknown> = {},
) {
  database
    .prepare(
      `INSERT INTO audit_logs
         (id, organization_id, actor_id, action, target_type, target_id, metadata_json, ip_address, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      crypto.randomUUID(),
      context.organizationId,
      context.actorId,
      action,
      targetType,
      targetId,
      stringifyJson(metadata),
      context.ipAddress ?? null,
      nowIso(),
    );
}

function projectRow(database: OmniDatabase, context: TenantContext, projectId: string) {
  return database
    .prepare("SELECT * FROM projects WHERE id = ? AND organization_id = ?")
    .get(projectId, context.organizationId) as ProjectRow | undefined;
}

function mapProjectSummary(row: ProjectSummaryRow): ProjectSummary {
  return {
    id: row.id,
    name: row.name,
    summary: row.summary,
    objective: row.objective,
    stage: row.stage,
    agentCount: row.agent_count,
    workflowCount: row.workflow_count,
    lastRunStatus: row.last_run_status,
    updatedAt: row.updated_at,
  };
}

function mapAgent(row: AgentRow): AgentDefinition & { createdAt: string; updatedAt: string } {
  return {
    id: row.id,
    name: row.name,
    role: row.role,
    goal: row.goal,
    model: row.model,
    tools: parseJson<string[]>(row.tools_json, []),
    guardrails: parseJson<string[]>(row.guardrails_json, []),
    color: row.color,
    position: row.position,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function defaultBrief(input: CreateProjectInput): ProjectBrief {
  return {
    problem: input.objective,
    audience: [],
    outcomes: input.summary ? [input.summary] : [],
    scope: [],
    nonGoals: [],
    constraints: ["Operate with least privilege", "Do not perform external writes; prepare operator handoff context only"],
    successMetrics: [],
    assumptions: [],
    approvalPolicy: "A human may accept or reject the prepared artifact. That decision never authorizes external execution, deployment, or elevated access.",
  };
}

function resolveDefaultModel(database: OmniDatabase, organizationId: string) {
  const row = database
    .prepare(
      `SELECT default_model
       FROM provider_configs
       WHERE organization_id = ? AND enabled = 1
       ORDER BY is_default DESC, created_at ASC
       LIMIT 1`,
    )
    .get(organizationId) as { default_model: string } | undefined;
  return row?.default_model ?? "gpt-5.6-terra";
}

function starterAgents(model: string): NonNullable<CreateProjectInput["agents"]> {
  return [
    {
      id: "strategist",
      name: "Scout",
      role: "Product strategist",
      goal: "Clarify the business outcome, users, constraints, and measurable definition of success.",
      model,
      tools: ["project_context"],
      guardrails: ["Surface assumptions", "Do not widen scope silently"],
      color: "#D8FF52",
      position: 0,
    },
    {
      id: "architect",
      name: "Atlas",
      role: "Agent architect",
      goal: "Turn the approved brief into a safe agent and workflow design with explicit boundaries.",
      model,
      tools: ["project_context", "workflow_designer"],
      guardrails: ["Prefer least privilege", "External writes are unavailable; prepare operator handoff context only"],
      color: "#75D7FF",
      position: 1,
    },
    {
      id: "builder",
      name: "Forge",
      role: "Implementation agent",
      goal: "Build, test, and document the approved implementation plan in an isolated workspace.",
      model,
      tools: ["workspace", "test_runner"],
      guardrails: ["Stay within the approved plan", "Report verification evidence"],
      color: "#FF8A69",
      position: 2,
    },
  ];
}

function starterWorkflow(agentIds: Record<string, string>): WorkflowDefinition {
  return {
    trigger: "manual",
    acceptanceTests: [],
    steps: [
      {
        id: "clarify",
        name: "Clarify the outcome",
        description: "Turn the initial request into a reviewable brief and identify unresolved decisions.",
        agentId: agentIds.strategist,
        needs: [],
        approval: "none",
        output: "Product brief and user stories",
      },
      {
        id: "design",
        name: "Design the system",
        description: "Define the agents, tools, workflow, permissions, and acceptance criteria for review.",
        agentId: agentIds.architect,
        needs: ["clarify"],
        approval: "none",
        output: "Agent and workflow plan",
      },
      {
        id: "build",
        name: "Build and verify",
        description: "Implement the reviewed plan, run checks, and prepare a concise artifact for sign-off.",
        agentId: agentIds.builder,
        needs: ["design"],
        approval: "always",
        output: "Reviewable implementation artifact and release notes",
      },
    ],
  };
}

export function listProjects(context: TenantContext): ProjectSummary[] {
  const rows = getDatabase()
    .prepare(
      `SELECT p.*,
              (SELECT COUNT(*) FROM agents a WHERE a.project_id = p.id) AS agent_count,
              (SELECT COUNT(*) FROM workflows w WHERE w.project_id = p.id) AS workflow_count,
              (SELECT r.status FROM runs r WHERE r.project_id = p.id ORDER BY r.created_at DESC LIMIT 1) AS last_run_status
       FROM projects p
       WHERE p.organization_id = ?
       ORDER BY p.updated_at DESC, p.id ASC`,
    )
    .all(context.organizationId) as ProjectSummaryRow[];
  return rows.map(mapProjectSummary);
}

export function getProject(context: TenantContext, projectId: string): ProjectDetail | null {
  const database = getDatabase();
  const project = projectRow(database, context, projectId);
  if (!project) return null;

  const agents = database
    .prepare(
      `SELECT a.* FROM agents a
       JOIN projects p ON p.id = a.project_id
       WHERE a.project_id = ? AND p.organization_id = ?
       ORDER BY a.position ASC, a.created_at ASC`,
    )
    .all(projectId, context.organizationId) as AgentRow[];
  const workflows = database
    .prepare(
      `SELECT w.* FROM workflows w
       JOIN projects p ON p.id = w.project_id
       WHERE w.project_id = ? AND p.organization_id = ?
       ORDER BY w.updated_at DESC`,
    )
    .all(projectId, context.organizationId) as WorkflowRow[];
  const recentRuns = database
    .prepare(
      `SELECT r.id, r.workflow_id, r.status, r.mode, r.input, r.started_at, r.completed_at, r.created_at, r.updated_at
       FROM runs r JOIN projects p ON p.id = r.project_id
       WHERE r.project_id = ? AND p.organization_id = ?
       ORDER BY r.created_at DESC LIMIT 20`,
    )
    .all(projectId, context.organizationId) as RunRow[];

  return {
    id: project.id,
    organizationId: project.organization_id,
    createdBy: project.created_by,
    name: project.name,
    summary: project.summary,
    objective: project.objective,
    stage: project.stage,
    brief: parseJson<ProjectBrief | null>(project.brief_json, null),
    agents: agents.map(mapAgent),
    workflows: workflows.map((workflow) => ({
      id: workflow.id,
      name: workflow.name,
      status: workflow.status,
      version: workflow.version,
      definition: normalizeWorkflowDefinition(parseJson<WorkflowDefinition>(workflow.definition_json, {
        trigger: "manual",
        acceptanceTests: [],
        steps: [],
      })),
      createdAt: workflow.created_at,
      updatedAt: workflow.updated_at,
    })),
    recentRuns: recentRuns.map((run) => ({
      id: run.id,
      workflowId: run.workflow_id,
      status: run.status,
      mode: run.mode,
      input: run.input,
      startedAt: run.started_at,
      completedAt: run.completed_at,
      createdAt: run.created_at,
      updatedAt: run.updated_at,
    })),
    createdAt: project.created_at,
    updatedAt: project.updated_at,
  };
}

export function createProject(context: TenantContext, input: CreateProjectInput): ProjectDetail {
  const database = getDatabase();
  const createdAt = nowIso();
  const projectId = crypto.randomUUID();
  const workflowId = crypto.randomUUID();
  const model = resolveDefaultModel(database, context.organizationId);
  const sourceAgents = input.agents?.length ? input.agents : starterAgents(model);
  const agentIds: Record<string, string> = {};
  const agents = sourceAgents.map((agent, index) => {
    const id = crypto.randomUUID();
    agentIds[agent.id ?? `agent-${index}`] = id;
    return { ...agent, id, position: agent.position ?? index, model: agent.model ?? model };
  });

  let workflowName = `${input.name} delivery workflow`;
  let workflowStatus = "draft";
  let workflowVersion = 1;
  let workflowDefinition: WorkflowDefinition;
  if (input.workflow) {
    workflowName = input.workflow.name;
    workflowStatus = input.workflow.status;
    workflowVersion = input.workflow.version;
    workflowDefinition = {
      trigger: input.workflow.trigger,
      acceptanceTests: input.workflow.acceptanceTests,
      steps: input.workflow.steps.map((step) => ({ ...step, agentId: agentIds[step.agentId] })),
    };
  } else {
    workflowDefinition = starterWorkflow(agentIds);
  }

  database.transaction(() => {
    database
      .prepare(
        `INSERT INTO projects
           (id, organization_id, created_by, name, summary, objective, stage, brief_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        projectId,
        context.organizationId,
        context.actorId,
        input.name,
        input.summary,
        input.objective,
        input.stage,
        stringifyJson(input.brief ?? defaultBrief(input)),
        createdAt,
        createdAt,
      );

    const insertAgent = database.prepare(
      `INSERT INTO agents
         (id, project_id, name, role, goal, model, tools_json, guardrails_json, color, position, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const agent of agents) {
      insertAgent.run(
        agent.id,
        projectId,
        agent.name,
        agent.role,
        agent.goal,
        agent.model,
        stringifyJson(agent.tools),
        stringifyJson(agent.guardrails),
        agent.color,
        agent.position,
        createdAt,
        createdAt,
      );
    }

    database
      .prepare(
        `INSERT INTO workflows
           (id, project_id, name, status, version, definition_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        workflowId,
        projectId,
        workflowName,
        workflowStatus,
        workflowVersion,
        stringifyJson(workflowDefinition),
        createdAt,
        createdAt,
      );
    writeAudit(database, context, "project.created", "project", projectId, {
      stage: input.stage,
      agentCount: agents.length,
      workflowId,
    });
  })();

  const project = getProject(context, projectId);
  if (!project) throw new HttpError(500, "The project was created but could not be loaded", "PROJECT_LOAD_FAILED");
  return project;
}

export function updateProject(context: TenantContext, projectId: string, input: UpdateProjectInput) {
  const database = getDatabase();
  if (!projectRow(database, context, projectId)) return null;

  const assignments: string[] = [];
  const values: Array<string | null> = [];
  const add = (column: string, value: string | null) => {
    assignments.push(`${column} = ?`);
    values.push(value);
  };
  if (input.name !== undefined) add("name", input.name);
  if (input.summary !== undefined) add("summary", input.summary);
  if (input.objective !== undefined) add("objective", input.objective);
  if (input.stage !== undefined) add("stage", input.stage);
  if (input.brief !== undefined) add("brief_json", input.brief === null ? null : stringifyJson(input.brief));
  const updatedAt = nowIso();
  add("updated_at", updatedAt);

  database.transaction(() => {
    database
      .prepare(`UPDATE projects SET ${assignments.join(", ")} WHERE id = ? AND organization_id = ?`)
      .run(...values, projectId, context.organizationId);
    writeAudit(database, context, "project.updated", "project", projectId, {
      fields: Object.keys(input),
    });
  })();
  return getProject(context, projectId);
}

export function deleteProject(context: TenantContext, projectId: string) {
  const database = getDatabase();
  const project = projectRow(database, context, projectId);
  if (!project) return false;
  database.transaction(() => {
    database.prepare("DELETE FROM projects WHERE id = ? AND organization_id = ?").run(projectId, context.organizationId);
    writeAudit(database, context, "project.deleted", "project", projectId, { name: project.name });
  })();
  return true;
}

function maskEncryptedSecret(payload: string | null) {
  return payload ? "••••••••" : null;
}

function mapProvider(row: ProviderRow): ProviderConfigView {
  return {
    id: row.id,
    provider: row.provider,
    label: row.label,
    baseUrl: row.base_url,
    defaultModel: row.default_model,
    enabled: row.enabled === 1,
    isDefault: row.is_default === 1,
    hasApiKey: Boolean(row.api_key_encrypted),
    apiKeyMasked: maskEncryptedSecret(row.api_key_encrypted),
    createdBy: row.created_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function providerRow(database: OmniDatabase, context: TenantContext, providerId: string) {
  return database
    .prepare("SELECT * FROM provider_configs WHERE id = ? AND organization_id = ?")
    .get(providerId, context.organizationId) as ProviderRow | undefined;
}

function promoteDefaultProvider(database: OmniDatabase, organizationId: string) {
  const current = database
    .prepare("SELECT id FROM provider_configs WHERE organization_id = ? AND is_default = 1 AND enabled = 1 LIMIT 1")
    .get(organizationId);
  if (current) return;
  const replacement = database
    .prepare(
      "SELECT id FROM provider_configs WHERE organization_id = ? AND enabled = 1 ORDER BY created_at ASC, id ASC LIMIT 1",
    )
    .get(organizationId) as { id: string } | undefined;
  if (replacement) {
    database.prepare("UPDATE provider_configs SET is_default = 1 WHERE id = ? AND organization_id = ?")
      .run(replacement.id, organizationId);
  }
}

export function listProviderConfigs(context: TenantContext): ProviderConfigView[] {
  if (!isOrganizationManager(context)) return [];
  const rows = getDatabase()
    .prepare(
      `SELECT * FROM provider_configs
       WHERE organization_id = ?
       ORDER BY is_default DESC, enabled DESC, created_at ASC`,
    )
    .all(context.organizationId) as ProviderRow[];
  return rows.map(mapProvider);
}

export function getProviderConfig(context: TenantContext, providerId: string) {
  if (!isOrganizationManager(context)) return null;
  const row = providerRow(getDatabase(), context, providerId);
  return row ? mapProvider(row) : null;
}

export function createProviderConfig(context: TenantContext, input: ProviderCreateInput) {
  requireOrganizationManager(context);
  const database = getDatabase();
  const id = crypto.randomUUID();
  const createdAt = nowIso();
  const encryptedApiKey = input.apiKey ? encryptSecret(input.apiKey) : null;

  return database.transaction(() => {
    const existingDefault = database
      .prepare("SELECT id FROM provider_configs WHERE organization_id = ? AND is_default = 1 LIMIT 1")
      .get(context.organizationId);
    const makeDefault = input.enabled && (input.isDefault || !existingDefault);
    if (makeDefault) {
      database.prepare("UPDATE provider_configs SET is_default = 0 WHERE organization_id = ?")
        .run(context.organizationId);
    }
    database
      .prepare(
        `INSERT INTO provider_configs
           (id, organization_id, provider, label, base_url, api_key_encrypted, default_model, enabled,
            is_default, created_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        context.organizationId,
        input.provider,
        input.label,
        input.baseUrl ?? null,
        encryptedApiKey,
        input.defaultModel,
        input.enabled ? 1 : 0,
        makeDefault ? 1 : 0,
        context.actorId,
        createdAt,
        createdAt,
      );
    writeAudit(database, context, "provider.created", "provider_config", id, {
      provider: input.provider,
      label: input.label,
      defaultModel: input.defaultModel,
      credentialConfigured: Boolean(input.apiKey),
    });
    return mapProvider(providerRow(database, context, id)!);
  }).immediate();
}

export function updateProviderConfig(context: TenantContext, input: ProviderUpdateInput) {
  requireOrganizationManager(context);
  const database = getDatabase();
  const encryptedApiKey = input.apiKey === undefined
    ? undefined
    : input.apiKey === null
      ? null
      : encryptSecret(input.apiKey);

  return database.transaction(() => {
    const existing = providerRow(database, context, input.id);
    if (!existing) return null;
    if (existing.provider === "custom" && input.baseUrl === null) {
      throw new HttpError(422, "A custom provider requires a base URL", "INVALID_PROVIDER_URL");
    }
    const effectiveEnabled = input.enabled ?? (existing.enabled === 1);
    const wantsDefault = input.isDefault ?? (input.enabled === false ? false : existing.is_default === 1);
    if (wantsDefault && !effectiveEnabled) {
      throw new HttpError(422, "A disabled provider cannot be the default", "INVALID_PROVIDER_DEFAULT");
    }

    const assignments: string[] = [];
    const values: Array<string | number | null> = [];
    const add = (column: string, value: string | number | null) => {
      assignments.push(`${column} = ?`);
      values.push(value);
    };
    if (input.label !== undefined) add("label", input.label);
    if (input.baseUrl !== undefined) add("base_url", input.baseUrl);
    if (encryptedApiKey !== undefined) add("api_key_encrypted", encryptedApiKey);
    if (input.defaultModel !== undefined) add("default_model", input.defaultModel);
    if (input.enabled !== undefined) add("enabled", input.enabled ? 1 : 0);
    if (input.isDefault !== undefined) add("is_default", input.isDefault ? 1 : 0);
    else if (input.enabled === false && existing.is_default === 1) add("is_default", 0);
    add("updated_at", nowIso());

    if (input.isDefault === true) {
      database.prepare("UPDATE provider_configs SET is_default = 0 WHERE organization_id = ?")
        .run(context.organizationId);
    }
    database
      .prepare(`UPDATE provider_configs SET ${assignments.join(", ")} WHERE id = ? AND organization_id = ?`)
      .run(...values, input.id, context.organizationId);
    promoteDefaultProvider(database, context.organizationId);
    writeAudit(database, context, "provider.updated", "provider_config", input.id, {
      fields: Object.keys(input).filter((field) => field !== "id" && field !== "apiKey"),
      credentialUpdated: input.apiKey !== undefined,
    });
    return mapProvider(providerRow(database, context, input.id)!);
  }).immediate();
}

export function deleteProviderConfig(context: TenantContext, providerId: string) {
  requireOrganizationManager(context);
  const database = getDatabase();
  return database.transaction(() => {
    const existing = providerRow(database, context, providerId);
    if (!existing) return false;
    database.prepare("DELETE FROM provider_configs WHERE id = ? AND organization_id = ?")
      .run(providerId, context.organizationId);
    promoteDefaultProvider(database, context.organizationId);
    writeAudit(database, context, "provider.deleted", "provider_config", providerId, {
      provider: existing.provider,
      label: existing.label,
    });
    return true;
  }).immediate();
}

export function getProfile(context: TenantContext) {
  const row = getDatabase()
    .prepare(
      `SELECT u.id, u.email, u.name, u.locale, u.avatar_url, u.created_at, u.updated_at,
              o.id AS organization_id, o.name AS organization_name, o.slug AS organization_slug,
              o.plan, m.role
       FROM users u
       JOIN memberships m ON m.user_id = u.id
       JOIN organizations o ON o.id = m.organization_id
       WHERE u.id = ? AND o.id = ? AND m.status = 'active'`,
    )
    .get(context.actorId, context.organizationId) as ProfileRow | undefined;
  if (!row) return null;
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    locale: row.locale,
    avatarUrl: row.avatar_url,
    role: row.role,
    organization: {
      id: row.organization_id,
      name: row.organization_name,
      slug: row.organization_slug,
      plan: row.plan,
    },
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function updateProfile(context: TenantContext, input: ProfileUpdateInput) {
  const database = getDatabase();
  if (!getProfile(context)) return null;
  const assignments: string[] = [];
  const values: Array<string | null> = [];
  const add = (column: string, value: string | null) => {
    assignments.push(`${column} = ?`);
    values.push(value);
  };
  if (input.name !== undefined) add("name", input.name);
  if (input.locale !== undefined) add("locale", input.locale);
  if (input.avatarUrl !== undefined) add("avatar_url", input.avatarUrl);
  add("updated_at", nowIso());

  database.transaction(() => {
    database.prepare(`UPDATE users SET ${assignments.join(", ")} WHERE id = ?`).run(...values, context.actorId);
    writeAudit(database, context, "profile.updated", "user", context.actorId, { fields: Object.keys(input) });
  })();
  return getProfile(context);
}

function memberRow(database: OmniDatabase, context: TenantContext, userId: string) {
  return database
    .prepare(
      `SELECT u.id, u.email, u.name, u.locale, u.avatar_url, m.role, m.status, m.created_at AS joined_at
       FROM memberships m JOIN users u ON u.id = m.user_id
       WHERE m.user_id = ? AND m.organization_id = ?`,
    )
    .get(userId, context.organizationId) as MemberRow | undefined;
}

function mapMember(row: MemberRow) {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    locale: row.locale,
    avatarUrl: row.avatar_url,
    role: row.role,
    status: row.status,
    joinedAt: row.joined_at,
  };
}

export function listMembers(context: TenantContext) {
  const rows = getDatabase()
    .prepare(
      `SELECT u.id, u.email, u.name, u.locale, u.avatar_url, m.role, m.status, m.created_at AS joined_at
       FROM memberships m JOIN users u ON u.id = m.user_id
       WHERE m.organization_id = ?
       ORDER BY CASE m.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 WHEN 'builder' THEN 2 ELSE 3 END,
                u.name COLLATE NOCASE ASC`,
    )
    .all(context.organizationId) as MemberRow[];
  return rows.map(mapMember);
}

export function listPendingInvitations(context: TenantContext) {
  if (!isOrganizationManager(context)) return [];
  const rows = getDatabase()
    .prepare(
      `SELECT i.id, i.email, i.role, i.expires_at, i.accepted_at, i.invited_by,
              u.name AS inviter_name, i.created_at
       FROM invitations i JOIN users u ON u.id = i.invited_by
       WHERE i.organization_id = ? AND i.accepted_at IS NULL AND i.expires_at > ?
       ORDER BY i.created_at DESC`,
    )
    .all(context.organizationId, nowIso()) as InvitationRow[];
  return rows.map((row) => ({
    id: row.id,
    email: row.email,
    role: row.role,
    expiresAt: row.expires_at,
    invitedBy: { id: row.invited_by, name: row.inviter_name },
    createdAt: row.created_at,
  }));
}

export function inviteMember(context: TenantContext, input: MemberInviteInput) {
  requireOrganizationManager(context);
  const database = getDatabase();
  if (input.role === "owner" && context.role !== "owner") {
    throw new HttpError(403, "Only an owner can invite another owner", "OWNER_REQUIRED");
  }
  const token = createOpaqueToken();
  const createdAt = nowIso();
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1_000).toISOString();

  return database.transaction(() => {
    const user = database.prepare("SELECT id FROM users WHERE email = ?").get(input.email) as { id: string } | undefined;
    if (user) {
      const existing = database
        .prepare("SELECT status FROM memberships WHERE user_id = ? AND organization_id = ?")
        .get(user.id, context.organizationId);
      if (existing) throw new HttpError(409, "This user is already a member", "MEMBER_EXISTS");
      database
        .prepare(
          "INSERT INTO memberships (user_id, organization_id, role, status, created_at) VALUES (?, ?, ?, 'active', ?)",
        )
        .run(user.id, context.organizationId, input.role, createdAt);
      writeAudit(database, context, "member.added", "user", user.id, { email: input.email, role: input.role });
      return { kind: "member" as const, member: mapMember(memberRow(database, context, user.id)!) };
    }

    const existingInvitation = database
      .prepare(
        `SELECT id FROM invitations
         WHERE organization_id = ? AND email = ? AND accepted_at IS NULL AND expires_at > ?`,
      )
      .get(context.organizationId, input.email, createdAt);
    if (existingInvitation) throw new HttpError(409, "An active invitation already exists", "INVITATION_EXISTS");

    const id = crypto.randomUUID();
    database
      .prepare(
        `INSERT INTO invitations
           (id, organization_id, email, role, token_hash, expires_at, invited_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(id, context.organizationId, input.email, input.role, hashToken(token), expiresAt, context.actorId, createdAt);
    writeAudit(database, context, "invitation.created", "invitation", id, { email: input.email, role: input.role });
    return {
      kind: "invitation" as const,
      invitation: { id, email: input.email, role: input.role, expiresAt, createdAt },
      invitationToken: token,
    };
  }).immediate();
}

function activeOwnerCount(database: OmniDatabase, organizationId: string) {
  const row = database
    .prepare(
      "SELECT COUNT(*) AS count FROM memberships WHERE organization_id = ? AND role = 'owner' AND status = 'active'",
    )
    .get(organizationId) as { count: number };
  return row.count;
}

export function updateMember(context: TenantContext, input: MemberUpdateInput) {
  requireOrganizationManager(context);
  const database = getDatabase();
  return database.transaction(() => {
    const existing = memberRow(database, context, input.userId);
    if (!existing) return null;
    if (context.role !== "owner" && (existing.role === "owner" || input.role === "owner")) {
      throw new HttpError(403, "Only an owner can change owner memberships", "OWNER_REQUIRED");
    }
    const removesActiveOwner =
      existing.role === "owner" &&
      existing.status === "active" &&
      ((input.role !== undefined && input.role !== "owner") || input.status === "suspended");
    if (removesActiveOwner && activeOwnerCount(database, context.organizationId) <= 1) {
      throw new HttpError(409, "The organization must keep at least one active owner", "LAST_OWNER");
    }

    const assignments: string[] = [];
    const values: string[] = [];
    if (input.role !== undefined) {
      assignments.push("role = ?");
      values.push(input.role);
    }
    if (input.status !== undefined) {
      assignments.push("status = ?");
      values.push(input.status);
    }
    database
      .prepare(`UPDATE memberships SET ${assignments.join(", ")} WHERE user_id = ? AND organization_id = ?`)
      .run(...values, input.userId, context.organizationId);
    if (input.status === "suspended") {
      database.prepare("DELETE FROM sessions WHERE user_id = ? AND organization_id = ?")
        .run(input.userId, context.organizationId);
    }
    writeAudit(database, context, "member.updated", "user", input.userId, {
      role: input.role,
      status: input.status,
    });
    return mapMember(memberRow(database, context, input.userId)!);
  }).immediate();
}

export function deleteMember(context: TenantContext, userId: string) {
  requireOrganizationManager(context);
  const database = getDatabase();
  return database.transaction(() => {
    const existing = memberRow(database, context, userId);
    if (!existing) return false;
    if (context.role !== "owner" && existing.role === "owner") {
      throw new HttpError(403, "Only an owner can remove another owner", "OWNER_REQUIRED");
    }
    if (existing.role === "owner" && existing.status === "active" && activeOwnerCount(database, context.organizationId) <= 1) {
      throw new HttpError(409, "The organization must keep at least one active owner", "LAST_OWNER");
    }
    database.prepare("DELETE FROM sessions WHERE user_id = ? AND organization_id = ?")
      .run(userId, context.organizationId);
    database.prepare("DELETE FROM memberships WHERE user_id = ? AND organization_id = ?")
      .run(userId, context.organizationId);
    writeAudit(database, context, "member.removed", "user", userId, {
      email: existing.email,
      role: existing.role,
    });
    return true;
  }).immediate();
}
