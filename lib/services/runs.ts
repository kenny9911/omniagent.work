import { getDatabase } from "@/lib/db/database";
import { parseJson } from "@/lib/db/json";
import type { Approval, RunEvent, RunStatus } from "@/lib/domain";
import { HttpError } from "@/lib/http";
import type { TenantContext } from "@/lib/db/repositories";
import { appendRunEvent, resolveRunRuntimeKind } from "@/lib/services/run-queue";
import type { z } from "zod";
import type { approvalDecisionSchema, createRunSchema } from "@/lib/validation/run";

type CreateRunInput = z.infer<typeof createRunSchema>;
type ApprovalDecisionInput = z.infer<typeof approvalDecisionSchema>;

interface RunRow {
  id: string;
  project_id: string;
  workflow_id: string | null;
  project_name: string;
  workflow_name: string | null;
  status: RunStatus;
  mode: string;
  input: string;
  codex_thread_id: string | null;
  codex_turn_id: string | null;
  runtime_kind: string | null;
  execution_phase: string;
  attempt: number;
  worker_id: string | null;
  lease_expires_at: string | null;
  next_attempt_at: string | null;
  failure_code: string | null;
  failure_message: string | null;
  result_json: string | null;
  started_at: string | null;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
}

interface EventRow {
  id: string;
  run_id: string;
  sequence: number;
  type: string;
  source: string;
  message: string;
  payload_json: string;
  created_at: string;
}

interface ApprovalRow {
  id: string;
  run_id: string;
  kind: string;
  title: string;
  description: string;
  risk: "low" | "medium" | "high";
  status: "pending" | "approved" | "rejected";
  requested_at: string;
  resolved_at: string | null;
  resolution_note: string | null;
}

function mapRun(row: RunRow) {
  return {
    id: row.id,
    projectId: row.project_id,
    workflowId: row.workflow_id,
    projectName: row.project_name,
    workflowName: row.workflow_name,
    status: row.status,
    mode: row.mode,
    input: row.input,
    codexThreadId: row.codex_thread_id,
    codexTurnId: row.codex_turn_id,
    runtimeKind: row.runtime_kind,
    executionPhase: row.execution_phase,
    attempt: row.attempt,
    workerId: row.worker_id,
    leaseExpiresAt: row.lease_expires_at,
    nextAttemptAt: row.next_attempt_at,
    failureCode: row.failure_code,
    failureMessage: row.failure_message,
    result: parseJson<Record<string, unknown> | null>(row.result_json, null),
    startedAt: row.started_at,
    completedAt: row.completed_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapEvent(row: EventRow): RunEvent {
  return { id: row.id, runId: row.run_id, sequence: row.sequence, type: row.type, source: row.source, message: row.message, payload: parseJson(row.payload_json, {}), createdAt: row.created_at };
}

function mapApproval(row: ApprovalRow): Approval {
  return { id: row.id, runId: row.run_id, kind: row.kind, title: row.title, description: row.description, risk: row.risk, status: row.status, requestedAt: row.requested_at, resolvedAt: row.resolved_at, resolutionNote: row.resolution_note };
}

function authorizedRunRow(context: TenantContext, runId: string) {
  return getDatabase().prepare(
    `SELECT r.*, p.name AS project_name, w.name AS workflow_name
     FROM runs r
     JOIN projects p ON p.id = r.project_id
     LEFT JOIN workflows w ON w.id = r.workflow_id
     WHERE r.id = ? AND p.organization_id = ?`,
  ).get(runId, context.organizationId) as RunRow | undefined;
}

export function listRuns(context: TenantContext, limit = 30) {
  const rows = getDatabase().prepare(
    `SELECT r.*, p.name AS project_name, w.name AS workflow_name
     FROM runs r
     JOIN projects p ON p.id = r.project_id
     LEFT JOIN workflows w ON w.id = r.workflow_id
     WHERE p.organization_id = ?
     ORDER BY r.created_at DESC LIMIT ?`,
  ).all(context.organizationId, Math.min(limit, 100)) as RunRow[];
  return rows.map(mapRun);
}

export function getRun(context: TenantContext, runId: string) {
  const row = authorizedRunRow(context, runId);
  if (!row) throw new HttpError(404, "Run not found", "RUN_NOT_FOUND");
  const events = getDatabase().prepare("SELECT * FROM run_events WHERE run_id = ? ORDER BY sequence").all(runId) as EventRow[];
  const approvals = getDatabase().prepare("SELECT * FROM approvals WHERE run_id = ? ORDER BY requested_at DESC").all(runId) as ApprovalRow[];
  return { ...mapRun(row), events: events.map(mapEvent), approvals: approvals.map(mapApproval) };
}

export function getRunEvents(context: TenantContext, runId: string, afterSequence = 0) {
  const run = authorizedRunRow(context, runId);
  if (!run) throw new HttpError(404, "Run not found", "RUN_NOT_FOUND");
  const rows = getDatabase().prepare("SELECT * FROM run_events WHERE run_id = ? AND sequence > ? ORDER BY sequence").all(runId, afterSequence) as EventRow[];
  return { events: rows.map(mapEvent), status: run.status };
}

export function createRun(context: TenantContext, input: CreateRunInput) {
  if (context.role === "viewer") throw new HttpError(403, "Your role cannot start runs", "INSUFFICIENT_ROLE");
  const database = getDatabase();
  const project = database.prepare("SELECT id, name FROM projects WHERE id = ? AND organization_id = ?").get(input.projectId, context.organizationId) as { id: string; name: string } | undefined;
  if (!project) throw new HttpError(404, "Project not found", "PROJECT_NOT_FOUND");
  const workflow = input.workflowId
    ? database.prepare("SELECT id, name FROM workflows WHERE id = ? AND project_id = ?").get(input.workflowId, input.projectId) as { id: string; name: string } | undefined
    : database.prepare("SELECT id, name FROM workflows WHERE project_id = ? ORDER BY status = 'active' DESC, version DESC LIMIT 1").get(input.projectId) as { id: string; name: string } | undefined;
  if (input.workflowId && !workflow) throw new HttpError(404, "Workflow not found", "WORKFLOW_NOT_FOUND");

  const id = crypto.randomUUID();
  const createdAt = new Date().toISOString();
  const runtime = resolveRunRuntimeKind(process.env.AGENT_RUNTIME);

  database.transaction(() => {
    database.prepare(
      `INSERT INTO runs
         (id, project_id, workflow_id, created_by, status, mode, input, runtime_kind, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'queued', ?, ?, ?, ?, ?)`,
    ).run(id, input.projectId, workflow?.id ?? null, context.actorId, input.mode, input.input, runtime, createdAt, createdAt);
    appendRunEvent(id, {
      type: "run.queued",
      source: "OmniAgent",
      message: `Run queued in ${input.mode} mode`,
      payload: { runtime, projectId: input.projectId, workflowId: workflow?.id ?? null },
      createdAt,
    }, { database });
    database.prepare("INSERT INTO audit_logs (id, organization_id, actor_id, action, target_type, target_id, metadata_json, ip_address, created_at) VALUES (?, ?, ?, 'run.created', 'run', ?, ?, ?, ?)")
      .run(crypto.randomUUID(), context.organizationId, context.actorId, id, JSON.stringify({ projectId: input.projectId, mode: input.mode, runtime, queued: true }), context.ipAddress ?? null, createdAt);
  })();

  return getRun(context, id);
}

export function decideApproval(context: TenantContext, approvalId: string, input: ApprovalDecisionInput) {
  if (context.role === "viewer") throw new HttpError(403, "Your role cannot resolve artifact reviews", "INSUFFICIENT_ROLE");
  const database = getDatabase();
  const now = new Date().toISOString();

  const runId = database.transaction(() => {
    const row = database.prepare(
      `SELECT a.*, p.organization_id, r.status AS run_status
       FROM approvals a JOIN runs r ON r.id = a.run_id JOIN projects p ON p.id = r.project_id
       WHERE a.id = ? AND p.organization_id = ?`,
    ).get(approvalId, context.organizationId) as (ApprovalRow & { organization_id: string; run_status: RunStatus }) | undefined;
    if (!row) throw new HttpError(404, "Approval not found", "APPROVAL_NOT_FOUND");
    if (row.status !== "pending") throw new HttpError(409, "This approval has already been resolved", "APPROVAL_ALREADY_RESOLVED");
    if (row.run_status !== "waiting_approval") {
      throw new HttpError(409, "The run is no longer waiting for this approval", "APPROVAL_RUN_NOT_WAITING");
    }

    const result = database.prepare("UPDATE approvals SET status = ?, resolved_at = ?, resolved_by = ?, resolution_note = ? WHERE id = ? AND status = 'pending'")
      .run(input.decision, now, context.actorId, input.note || null, approvalId);
    if (result.changes !== 1) throw new HttpError(409, "This approval was resolved by someone else", "STALE_APPROVAL");
    appendRunEvent(row.run_id, {
      type: `approval.${input.decision}`,
      source: "Human reviewer",
      message: input.decision === "approved"
        ? "Prepared artifact accepted; the run closed without external execution"
        : "Prepared artifact rejected; the run closed without external execution",
      payload: {
        approvalId,
        note: input.note,
        decisionScope: "prepared_artifact",
        externalActionPerformed: false,
      },
      createdAt: now,
    }, { database });
    const updatedRun = database.prepare(
      `UPDATE runs
       SET status = ?, execution_phase = ?, completed_at = ?, updated_at = ?,
           worker_id = NULL, lease_token = NULL, lease_expires_at = NULL, heartbeat_at = NULL
       WHERE id = ? AND status = 'waiting_approval'`,
    ).run(
      input.decision === "approved" ? "completed" : "cancelled",
      input.decision === "approved" ? "artifact_accepted" : "artifact_rejected",
      now,
      now,
      row.run_id,
    );
    if (updatedRun.changes !== 1) {
      throw new HttpError(409, "The run approval state changed", "STALE_APPROVAL_RUN");
    }
    database.prepare("INSERT INTO audit_logs (id, organization_id, actor_id, action, target_type, target_id, metadata_json, ip_address, created_at) VALUES (?, ?, ?, ?, 'approval', ?, ?, ?, ?)")
      .run(crypto.randomUUID(), context.organizationId, context.actorId, `approval.${input.decision}`, approvalId, JSON.stringify({
        runId: row.run_id,
        note: input.note,
        decisionScope: "prepared_artifact",
        externalActionPerformed: false,
      }), context.ipAddress ?? null, now);
    return row.run_id;
  }).immediate();
  return getRun(context, runId);
}
