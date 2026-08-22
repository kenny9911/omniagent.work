export type OrgRole = "owner" | "admin" | "builder" | "viewer";
export type ProjectStage = "discovery" | "brief" | "design" | "ready" | "running";
export type RunStatus = "queued" | "planning" | "running" | "waiting_approval" | "completed" | "failed" | "cancelled";
export type ApprovalStatus = "pending" | "approved" | "rejected";
export type ProviderKind = "openai" | "anthropic" | "google" | "openrouter" | "custom";

export interface SessionUser {
  id: string;
  email: string;
  name: string;
  locale: string;
  organizationId: string;
  organizationName: string;
  role: OrgRole;
}

export interface ProjectBrief {
  problem: string;
  audience: string[];
  outcomes: string[];
  scope: string[];
  nonGoals: string[];
  constraints: string[];
  successMetrics: string[];
  assumptions: string[];
  approvalPolicy: string;
}

export interface AgentDefinition {
  id: string;
  name: string;
  role: string;
  goal: string;
  model: string;
  tools: string[];
  guardrails: string[];
  color: string;
  position: number;
}

export interface WorkflowStep {
  id: string;
  name: string;
  description: string;
  agentId: string;
  needs: string[];
  approval: "none" | "before_write" | "always";
  output: string;
}

export interface WorkflowDefinition {
  trigger: "manual" | "schedule" | "webhook";
  acceptanceTests: string[];
  steps: WorkflowStep[];
}

export function normalizeWorkflowDefinition(definition: WorkflowDefinition): WorkflowDefinition {
  return {
    ...definition,
    acceptanceTests: Array.isArray(definition.acceptanceTests)
      ? definition.acceptanceTests.filter((item): item is string => typeof item === "string" && item.trim().length > 0)
      : [],
  };
}

export interface ProjectSummary {
  id: string;
  name: string;
  summary: string;
  objective: string;
  stage: ProjectStage;
  agentCount: number;
  workflowCount: number;
  lastRunStatus: RunStatus | null;
  updatedAt: string;
}

export interface RunEvent {
  id: string;
  runId: string;
  sequence: number;
  type: string;
  source: string;
  message: string;
  payload: Record<string, unknown>;
  createdAt: string;
}

export interface Approval {
  id: string;
  runId: string;
  kind: string;
  title: string;
  description: string;
  risk: "low" | "medium" | "high";
  status: ApprovalStatus;
  requestedAt: string;
  resolvedAt: string | null;
  resolutionNote: string | null;
}
