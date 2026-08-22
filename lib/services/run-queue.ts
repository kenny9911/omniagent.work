import type Database from "better-sqlite3";

import { getDatabase } from "@/lib/db/database";
import { parseJson, stringifyJson } from "@/lib/db/json";
import {
  normalizeWorkflowDefinition,
  type AgentDefinition,
  type ProjectBrief,
  type RunEvent,
  type WorkflowDefinition,
} from "@/lib/domain";
import type { OmniRuntimeKind } from "@/lib/codex/runtime";

export type RunMode = "safe" | "sandbox" | "live";
export type RunRuntimeKind = OmniRuntimeKind;

export interface ClaimedRun {
  id: string;
  organizationId: string;
  createdBy: string;
  projectId: string;
  projectName: string;
  projectSummary: string;
  projectObjective: string;
  projectBrief: ProjectBrief | null;
  workflowId: string | null;
  workflowName: string | null;
  workflowDefinition: WorkflowDefinition | null;
  agents: AgentDefinition[];
  input: string;
  mode: RunMode;
  runtimeKind: RunRuntimeKind;
  executionPhase: string;
  attempt: number;
  leaseToken: string;
  workerId: string;
  leaseExpiresAt: string;
  codexThreadId: string | null;
  codexTurnId: string | null;
  defaultModel: string | null;
}

export interface NewRunEvent {
  type: string;
  source: string;
  message: string;
  payload?: unknown;
  createdAt?: string;
}

export interface RunSuccess {
  finalResponse: string;
  result: unknown;
  approvalRequired: boolean;
}

interface RunClaimRow {
  id: string;
  project_id: string;
  workflow_id: string | null;
  created_by: string;
  status: string;
  mode: RunMode;
  input: string;
  runtime_kind: string | null;
  execution_phase: string;
  attempt: number;
  lease_token: string;
  worker_id: string;
  lease_expires_at: string;
  codex_thread_id: string | null;
  codex_turn_id: string | null;
  organization_id: string;
  project_name: string;
  project_summary: string;
  project_objective: string;
  brief_json: string | null;
  workflow_name: string | null;
  definition_json: string | null;
  default_model: string | null;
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
}

interface CandidateRow {
  id: string;
  status: string;
  attempt: number;
  lease_token: string | null;
  runtime_kind: string | null;
  organization_id: string;
}

export class RunLeaseLostError extends Error {
  constructor(readonly runId: string) {
    super(`Run lease is no longer owned: ${runId}`);
    this.name = "RunLeaseLostError";
  }
}

export function resolveRunRuntimeKind(value?: string | null): RunRuntimeKind {
  const normalized = value?.trim().toLowerCase();
  switch (normalized) {
    case undefined:
    case "":
    case "mock":
      return "mock";
    case "codex":
    case "codex-sdk":
      return "codex-sdk";
    case "codex-app-server":
    case "app-server":
      return "codex-app-server";
    default:
      throw new Error(`Unsupported Codex runtime: ${value}`);
  }
}

function plusMilliseconds(now: Date, milliseconds: number) {
  return new Date(now.getTime() + milliseconds).toISOString();
}

function eventFromRow(input: NewRunEvent, id: string, runId: string, sequence: number, createdAt: string): RunEvent {
  return {
    id,
    runId,
    sequence,
    type: input.type,
    source: input.source,
    message: input.message,
    payload: (input.payload && typeof input.payload === "object" ? input.payload : {}) as Record<string, unknown>,
    createdAt,
  };
}

function appendRunEventInTransaction(
  database: Database.Database,
  runId: string,
  input: NewRunEvent,
  leaseToken?: string,
) {
  const createdAt = input.createdAt ?? new Date().toISOString();
  const sequence = leaseToken
    ? database
        .prepare(
          `UPDATE runs
           SET event_sequence = event_sequence + 1, updated_at = ?
           WHERE id = ? AND lease_token = ?
           RETURNING event_sequence`,
        )
        .get(createdAt, runId, leaseToken) as { event_sequence: number } | undefined
    : database
        .prepare(
          `UPDATE runs
           SET event_sequence = event_sequence + 1, updated_at = ?
           WHERE id = ?
           RETURNING event_sequence`,
        )
        .get(createdAt, runId) as { event_sequence: number } | undefined;
  if (!sequence) throw new RunLeaseLostError(runId);

  const id = crypto.randomUUID();
  database
    .prepare(
      `INSERT INTO run_events
         (id, run_id, sequence, type, source, message, payload_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      id,
      runId,
      sequence.event_sequence,
      input.type,
      input.source,
      input.message.slice(0, 4_000),
      stringifyJson(input.payload ?? {}),
      createdAt,
    );
  return eventFromRow(input, id, runId, sequence.event_sequence, createdAt);
}

export function appendRunEvent(
  runId: string,
  input: NewRunEvent,
  options: { database?: Database.Database; leaseToken?: string } = {},
) {
  const database = options.database ?? getDatabase();
  return database.transaction(() => appendRunEventInTransaction(database, runId, input, options.leaseToken))();
}

function writeWorkerAudit(
  database: Database.Database,
  organizationId: string,
  action: string,
  runId: string,
  metadata: Record<string, unknown>,
  createdAt: string,
) {
  database
    .prepare(
      `INSERT INTO audit_logs
         (id, organization_id, actor_id, action, target_type, target_id, metadata_json, created_at)
       VALUES (?, ?, NULL, ?, 'run', ?, ?, ?)`,
    )
    .run(crypto.randomUUID(), organizationId, action, runId, stringifyJson(metadata), createdAt);
}

function loadClaim(database: Database.Database, runId: string, leaseToken: string): ClaimedRun {
  const row = database
    .prepare(
      `SELECT r.*, p.organization_id, p.name AS project_name,
              p.summary AS project_summary, p.objective AS project_objective, p.brief_json,
              w.name AS workflow_name, w.definition_json,
              (SELECT pc.default_model
               FROM provider_configs pc
               WHERE pc.organization_id = p.organization_id AND pc.enabled = 1
               ORDER BY pc.is_default DESC, pc.created_at ASC LIMIT 1) AS default_model
       FROM runs r
       JOIN projects p ON p.id = r.project_id
       LEFT JOIN workflows w ON w.id = r.workflow_id
       WHERE r.id = ? AND r.lease_token = ?`,
    )
    .get(runId, leaseToken) as RunClaimRow | undefined;
  if (!row) throw new RunLeaseLostError(runId);

  const agents = database
    .prepare(
      `SELECT id, name, role, goal, model, tools_json, guardrails_json, color, position
       FROM agents WHERE project_id = ? ORDER BY position, created_at`,
    )
    .all(row.project_id) as AgentRow[];
  const workflowDefinition = parseJson<WorkflowDefinition | null>(row.definition_json, null);

  return {
    id: row.id,
    organizationId: row.organization_id,
    createdBy: row.created_by,
    projectId: row.project_id,
    projectName: row.project_name,
    projectSummary: row.project_summary,
    projectObjective: row.project_objective,
    projectBrief: parseJson<ProjectBrief | null>(row.brief_json, null),
    workflowId: row.workflow_id,
    workflowName: row.workflow_name,
    workflowDefinition: workflowDefinition ? normalizeWorkflowDefinition(workflowDefinition) : null,
    agents: agents.map((agent) => ({
      id: agent.id,
      name: agent.name,
      role: agent.role,
      goal: agent.goal,
      model: agent.model,
      tools: parseJson<string[]>(agent.tools_json, []),
      guardrails: parseJson<string[]>(agent.guardrails_json, []),
      color: agent.color,
      position: agent.position,
    })),
    input: row.input,
    mode: row.mode,
    runtimeKind: resolveRunRuntimeKind(row.runtime_kind),
    executionPhase: row.execution_phase,
    attempt: row.attempt,
    leaseToken: row.lease_token,
    workerId: row.worker_id,
    leaseExpiresAt: row.lease_expires_at,
    codexThreadId: row.codex_thread_id,
    codexTurnId: row.codex_turn_id,
    defaultModel: row.default_model,
  };
}

export function claimNextRun({
  workerId,
  leaseMs,
  maxAttempts,
  defaultRuntime,
  database = getDatabase(),
  now = new Date(),
}: {
  workerId: string;
  leaseMs: number;
  maxAttempts: number;
  defaultRuntime: RunRuntimeKind;
  database?: Database.Database;
  now?: Date;
}): ClaimedRun | null {
  const nowIso = now.toISOString();
  const claim = database.transaction(() => {
    const candidate = database
      .prepare(
        `SELECT r.id, r.status, r.attempt, r.lease_token, r.runtime_kind, p.organization_id
         FROM runs r
         JOIN projects p ON p.id = r.project_id
         WHERE (
           (r.status = 'queued' AND (r.next_attempt_at IS NULL OR r.next_attempt_at <= ?))
           OR
           (r.status IN ('planning', 'running') AND r.lease_expires_at IS NOT NULL AND r.lease_expires_at <= ?)
         )
         ORDER BY CASE WHEN r.status IN ('planning', 'running') THEN 0 ELSE 1 END,
                  r.created_at ASC
         LIMIT 1`,
      )
      .get(nowIso, nowIso) as CandidateRow | undefined;
    if (!candidate) return null;

    if (candidate.attempt >= maxAttempts) {
      database
        .prepare(
          `UPDATE runs
           SET status = 'failed', completed_at = ?, updated_at = ?,
               failure_code = 'WORKER_LEASE_EXHAUSTED',
               failure_message = 'The run exceeded its recovery attempt limit',
               worker_id = NULL, lease_token = NULL, lease_expires_at = NULL, heartbeat_at = NULL
           WHERE id = ?`,
        )
        .run(nowIso, nowIso, candidate.id);
      appendRunEventInTransaction(database, candidate.id, {
        type: "run.failed",
        source: "OmniAgent worker",
        message: "Run failed after its worker lease expired too many times",
        payload: { code: "WORKER_LEASE_EXHAUSTED", attempts: candidate.attempt },
        createdAt: nowIso,
      });
      writeWorkerAudit(database, candidate.organization_id, "run.failed", candidate.id, {
        code: "WORKER_LEASE_EXHAUSTED",
        attempts: candidate.attempt,
      }, nowIso);
      return null;
    }

    const leaseToken = crypto.randomUUID();
    const leaseExpiresAt = plusMilliseconds(now, leaseMs);
    const runtimeKind = resolveRunRuntimeKind(candidate.runtime_kind ?? defaultRuntime);
    const result = database
      .prepare(
        `UPDATE runs
         SET status = 'planning', runtime_kind = ?, attempt = attempt + 1,
             worker_id = ?, lease_token = ?, lease_expires_at = ?, heartbeat_at = ?,
             next_attempt_at = NULL, failure_code = NULL, failure_message = NULL,
             started_at = COALESCE(started_at, ?), completed_at = NULL, updated_at = ?
         WHERE id = ? AND status = ? AND COALESCE(lease_token, '') = COALESCE(?, '')`,
      )
      .run(
        runtimeKind,
        workerId,
        leaseToken,
        leaseExpiresAt,
        nowIso,
        nowIso,
        nowIso,
        candidate.id,
        candidate.status,
        candidate.lease_token,
      );
    if (result.changes !== 1) return null;

    appendRunEventInTransaction(database, candidate.id, {
      type: candidate.status === "queued" ? "worker.claimed" : "worker.reclaimed",
      source: "OmniAgent worker",
      message: candidate.status === "queued" ? "A worker claimed the queued run" : "A worker recovered the expired run",
      payload: { workerId, runtime: runtimeKind, previousStatus: candidate.status, attempt: candidate.attempt + 1 },
      createdAt: nowIso,
    }, leaseToken);
    writeWorkerAudit(database, candidate.organization_id, "run.claimed", candidate.id, {
      workerId,
      runtime: runtimeKind,
      attempt: candidate.attempt + 1,
      reclaimed: candidate.status !== "queued",
    }, nowIso);
    return loadClaim(database, candidate.id, leaseToken);
  });

  return claim.immediate();
}

export function renewRunLease(
  claim: Pick<ClaimedRun, "id" | "leaseToken">,
  leaseMs: number,
  database: Database.Database = getDatabase(),
  now = new Date(),
) {
  const nowIso = now.toISOString();
  const result = database
    .prepare(
      `UPDATE runs
       SET heartbeat_at = ?, lease_expires_at = ?, updated_at = ?
       WHERE id = ? AND lease_token = ? AND status IN ('planning', 'running')`,
    )
    .run(nowIso, plusMilliseconds(now, leaseMs), nowIso, claim.id, claim.leaseToken);
  return result.changes === 1;
}

export function markRunRunning(claim: ClaimedRun, database: Database.Database = getDatabase(), now = new Date()) {
  const nowIso = now.toISOString();
  database.transaction(() => {
    const result = database
      .prepare("UPDATE runs SET status = 'running', updated_at = ? WHERE id = ? AND lease_token = ? AND status = 'planning'")
      .run(nowIso, claim.id, claim.leaseToken);
    if (result.changes !== 1) throw new RunLeaseLostError(claim.id);
    appendRunEventInTransaction(database, claim.id, {
      type: "run.running",
      source: "OmniAgent worker",
      message: `Execution started with the ${claim.runtimeKind} runtime`,
      payload: { runtime: claim.runtimeKind, mode: claim.mode, attempt: claim.attempt },
      createdAt: nowIso,
    }, claim.leaseToken);
  })();
}

export function recordRuntimeIdentifiers(
  claim: Pick<ClaimedRun, "id" | "leaseToken">,
  identifiers: { threadId?: string; turnId?: string },
  database: Database.Database = getDatabase(),
) {
  if (!identifiers.threadId && !identifiers.turnId) return;
  const result = database
    .prepare(
      `UPDATE runs
       SET codex_thread_id = COALESCE(?, codex_thread_id),
           codex_turn_id = COALESCE(?, codex_turn_id)
       WHERE id = ? AND lease_token = ?`,
    )
    .run(identifiers.threadId ?? null, identifiers.turnId ?? null, claim.id, claim.leaseToken);
  if (result.changes !== 1) throw new RunLeaseLostError(claim.id);
}

export function settleRunSuccess(
  claim: ClaimedRun,
  success: RunSuccess,
  database: Database.Database = getDatabase(),
  now = new Date(),
) {
  const nowIso = now.toISOString();
  return database.transaction(() => {
    const approvalId = success.approvalRequired ? crypto.randomUUID() : null;
    const event = appendRunEventInTransaction(database, claim.id, success.approvalRequired
      ? {
          type: "approval.requested",
          source: "OmniAgent worker",
          message: "The prepared artifact is ready for human review; no external action has been taken",
          payload: {
            approvalId,
            phase: "artifact_review",
            runtime: claim.runtimeKind,
            decisionScope: "prepared_artifact",
            externalActionPerformed: false,
          },
          createdAt: nowIso,
        }
      : {
          type: "run.completed",
          source: "OmniAgent worker",
          message: "Preparation run completed; no external connector action was performed",
          payload: {
            runtime: claim.runtimeKind,
            attempt: claim.attempt,
            phase: "prepared",
            externalActionPerformed: false,
          },
          createdAt: nowIso,
        }, claim.leaseToken);

    if (approvalId) {
      const description = success.finalResponse.trim()
        ? `Review the prepared artifact below. Accepting it records human sign-off and closes this run. It does not execute or authorize any external system change.\n\nPrepared artifact:\n${success.finalResponse.slice(0, 1_500)}`
        : "Review the prepared artifact. Accepting it records human sign-off and closes this run. It does not execute or authorize any external system change.";
      database
        .prepare(
          `INSERT INTO approvals
             (id, run_id, event_id, kind, title, description, risk, status, requested_at)
           VALUES (?, ?, ?, 'artifact_review', 'Accept the prepared artifact', ?, ?, 'pending', ?)`,
        )
        .run(
          approvalId,
          claim.id,
          event.id,
          description,
          claim.mode === "live" ? "high" : claim.mode === "sandbox" ? "medium" : "low",
          nowIso,
        );
    }

    const result = database
      .prepare(
        `UPDATE runs
         SET status = ?, execution_phase = ?, result_json = ?, completed_at = ?, updated_at = ?,
             worker_id = NULL, lease_token = NULL, lease_expires_at = NULL, heartbeat_at = NULL,
             next_attempt_at = NULL, failure_code = NULL, failure_message = NULL
         WHERE id = ? AND lease_token = ?`,
      )
      .run(
        approvalId ? "waiting_approval" : "completed",
        approvalId ? "artifact_review" : "prepared",
        stringifyJson(success.result),
        approvalId ? null : nowIso,
        nowIso,
        claim.id,
        claim.leaseToken,
      );
    if (result.changes !== 1) throw new RunLeaseLostError(claim.id);
    writeWorkerAudit(database, claim.organizationId, approvalId ? "run.waiting_approval" : "run.completed", claim.id, {
      runtime: claim.runtimeKind,
      attempt: claim.attempt,
      approvalId,
    }, nowIso);
    return { approvalId, status: approvalId ? "waiting_approval" as const : "completed" as const };
  })();
}

export function settleRunFailure(
  claim: ClaimedRun,
  error: unknown,
  options: { maxAttempts: number; retryBaseMs: number },
  database: Database.Database = getDatabase(),
  now = new Date(),
) {
  const message = error instanceof Error ? error.message : "Run execution failed";
  const code = error instanceof Error && error.name ? error.name.toUpperCase() : "RUN_EXECUTION_FAILED";
  const retry = claim.attempt < options.maxAttempts;
  const retryDelay = Math.min(options.retryBaseMs * 2 ** Math.max(0, claim.attempt - 1), 15 * 60_000);
  const nowIso = now.toISOString();
  const nextAttemptAt = retry ? plusMilliseconds(now, retryDelay) : null;

  return database.transaction(() => {
    appendRunEventInTransaction(database, claim.id, {
      type: retry ? "run.retry_scheduled" : "run.failed",
      source: "OmniAgent worker",
      message: retry ? "Execution failed and will be retried" : "Execution failed",
      payload: { code, message: message.slice(0, 2_000), attempt: claim.attempt, nextAttemptAt },
      createdAt: nowIso,
    }, claim.leaseToken);
    const result = database
      .prepare(
        `UPDATE runs
         SET status = ?, failure_code = ?, failure_message = ?, next_attempt_at = ?,
             completed_at = ?, updated_at = ?,
             worker_id = NULL, lease_token = NULL, lease_expires_at = NULL, heartbeat_at = NULL
         WHERE id = ? AND lease_token = ?`,
      )
      .run(
        retry ? "queued" : "failed",
        code,
        message.slice(0, 4_000),
        nextAttemptAt,
        retry ? null : nowIso,
        nowIso,
        claim.id,
        claim.leaseToken,
      );
    if (result.changes !== 1) throw new RunLeaseLostError(claim.id);
    writeWorkerAudit(database, claim.organizationId, retry ? "run.retry_scheduled" : "run.failed", claim.id, {
      code,
      attempt: claim.attempt,
      nextAttemptAt,
    }, nowIso);
    return { status: retry ? "queued" as const : "failed" as const, nextAttemptAt };
  })();
}
