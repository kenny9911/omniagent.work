import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { closeDatabaseForTests, getDatabase } from "@/lib/db/database";
import type { TenantContext } from "@/lib/db/repositories";
import {
  appendRunEvent,
  claimNextRun,
  resolveRunRuntimeKind,
  RunLeaseLostError,
} from "@/lib/services/run-queue";
import { assertRuntimeIsolation, RunWorker, type RuntimeExecutionContext } from "@/lib/services/run-worker";
import { createRun, decideApproval, getRun } from "@/lib/services/runs";

const context: TenantContext = {
  organizationId: "org_test",
  actorId: "usr_test",
  role: "owner",
};

let temporaryDirectory = "";
let previousDatabasePath: string | undefined;
let previousRuntime: string | undefined;

beforeEach(() => {
  closeDatabaseForTests();
  temporaryDirectory = mkdtempSync(join(tmpdir(), "omniagent-worker-test-"));
  previousDatabasePath = process.env.DATABASE_PATH;
  previousRuntime = process.env.AGENT_RUNTIME;
  process.env.DATABASE_PATH = join(temporaryDirectory, "worker.sqlite");
  process.env.AGENT_RUNTIME = "mock";
  seedTenant();
});

afterEach(() => {
  closeDatabaseForTests();
  if (previousDatabasePath === undefined) delete process.env.DATABASE_PATH;
  else process.env.DATABASE_PATH = previousDatabasePath;
  if (previousRuntime === undefined) delete process.env.AGENT_RUNTIME;
  else process.env.AGENT_RUNTIME = previousRuntime;
  rmSync(temporaryDirectory, { recursive: true, force: true });
});

describe("RunWorker", () => {
  it("fails closed for non-mock production runtimes without an isolation attestation", () => {
    try {
      vi.stubEnv("NODE_ENV", "production");
      vi.stubEnv("RUN_ISOLATION_VERIFIED", "");
      expect(() => assertRuntimeIsolation("mock")).not.toThrow();
      expect(() => assertRuntimeIsolation("codex-sdk")).toThrow("verified per-run isolation");
      vi.stubEnv("RUN_ISOLATION_VERIFIED", "true");
      expect(() => assertRuntimeIsolation("codex-app-server")).not.toThrow();
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("creates a private workspace and Codex state home for each claimed run", async () => {
    const created = createRun(context, {
      projectId: "prj_test",
      workflowId: "wfl_test",
      input: "Verify runtime isolation paths",
      mode: "safe",
    });
    let executionContext: RuntimeExecutionContext | undefined;
    const runtimeStateRoot = join(temporaryDirectory, "runtime-state");
    const worker = new RunWorker({
      database: getDatabase(),
      workerId: "worker-paths",
      workspaceRoot: join(temporaryDirectory, "workspaces"),
      runtimeStateRoot,
      executor: async (_claim, value) => {
        executionContext = value;
        return {
          threadId: "thread-paths",
          turnId: "turn-paths",
          finalResponse: "Done",
          items: [],
          usage: null,
        };
      },
    });

    await expect(worker.runOnce()).resolves.toBe(true);
    expect(executionContext?.workspace).toBe(join(temporaryDirectory, "workspaces", "org_test", "prj_test", created.id));
    expect(executionContext?.runtimeHome).toBe(join(runtimeStateRoot, "org_test", "prj_test", created.id));
    expect(statSync(executionContext!.workspace).isDirectory()).toBe(true);
    expect(statSync(join(executionContext!.runtimeHome, "codex")).isDirectory()).toBe(true);
    expect(statSync(join(executionContext!.runtimeHome, "tmp")).isDirectory()).toBe(true);
  });

  it("fails closed on an unknown configured runtime", () => {
    expect(() => resolveRunRuntimeKind("codex-app-sever")).toThrow(
      "Unsupported Codex runtime: codex-app-sever",
    );
  });

  it("claims a queued run, persists mapped runtime events, and stops for prepared-artifact review", async () => {
    const created = createRun(context, {
      projectId: "prj_test",
      workflowId: "wfl_test",
      input: "Prepare a customer response with cited evidence",
      mode: "sandbox",
    });
    expect(created.status).toBe("queued");
    expect(created.events.map((event) => event.type)).toEqual(["run.queued"]);

    const worker = new RunWorker({
      database: getDatabase(),
      workerId: "worker-test",
      workspaceRoot: join(temporaryDirectory, "workspaces"),
      leaseMs: 5_000,
      maxExecutionMs: 10_000,
    });
    await expect(worker.runOnce()).resolves.toBe(true);

    const finished = getRun(context, created.id);
    expect(finished).toMatchObject({
      status: "waiting_approval",
      executionPhase: "artifact_review",
      runtimeKind: "mock",
      attempt: 1,
      codexThreadId: "mock-thread-0001",
      codexTurnId: "mock-turn-0001",
      failureCode: null,
    });
    expect(finished.events.map((event) => event.sequence)).toEqual(
      Array.from({ length: finished.events.length }, (_, index) => index + 1),
    );
    expect(finished.events.map((event) => event.type)).toEqual(expect.arrayContaining([
      "worker.claimed",
      "run.running",
      "runtime.started",
      "thread.started",
      "turn.started",
      "item.completed",
      "usage.updated",
      "turn.completed",
      "approval.requested",
    ]));
    expect(finished.approvals).toHaveLength(1);
    expect(finished.events.find((event) => event.type === "approval.requested")).toMatchObject({
      message: "The prepared artifact is ready for human review; no external action has been taken",
      payload: {
        decisionScope: "prepared_artifact",
        externalActionPerformed: false,
        phase: "artifact_review",
      },
    });
    expect(finished.approvals[0]).toMatchObject({
      kind: "artifact_review",
      title: "Accept the prepared artifact",
      status: "pending",
      risk: "medium",
    });
    expect(finished.approvals[0].description).toContain("records human sign-off and closes this run");
    expect(finished.approvals[0].description).toContain("does not execute or authorize any external system change");
    expect(finished.result).toMatchObject({ usage: { inputTokens: 240, outputTokens: 90, totalTokens: 330 } });

    const approved = decideApproval(context, finished.approvals[0].id, { decision: "approved", note: "Reviewed" });
    expect(approved).toMatchObject({ status: "completed", executionPhase: "artifact_accepted" });
    expect(approved.events.at(-1)).toMatchObject({
      type: "approval.approved",
      sequence: approved.events.length,
      message: "Prepared artifact accepted; the run closed without external execution",
      payload: {
        decisionScope: "prepared_artifact",
        externalActionPerformed: false,
      },
    });
  });

  it("records an ungated run as preparation-only completion", async () => {
    getDatabase().prepare("UPDATE workflows SET definition_json = ? WHERE id = 'wfl_test'").run(JSON.stringify({
      trigger: "manual",
      steps: [{
        id: "prepare",
        name: "Prepare response",
        description: "Draft the response",
        agentId: "agt_test",
        needs: [],
        approval: "none",
        output: "Prepared response",
      }],
    }));
    const created = createRun(context, {
      projectId: "prj_test",
      workflowId: "wfl_test",
      input: "Prepare a response without external delivery",
      mode: "safe",
    });
    const worker = new RunWorker({
      database: getDatabase(),
      workerId: "worker-preparation-only",
      workspaceRoot: join(temporaryDirectory, "workspaces"),
    });

    await expect(worker.runOnce()).resolves.toBe(true);

    const completed = getRun(context, created.id);
    expect(completed).toMatchObject({ status: "completed", executionPhase: "prepared", approvals: [] });
    expect(completed.events.at(-1)).toMatchObject({
      type: "run.completed",
      message: "Preparation run completed; no external connector action was performed",
      payload: { phase: "prepared", externalActionPerformed: false },
    });
  });

  it("records rejection as an artifact decision without external execution", async () => {
    const created = createRun(context, {
      projectId: "prj_test",
      workflowId: "wfl_test",
      input: "Prepare a response for rejection review",
      mode: "sandbox",
    });
    const worker = new RunWorker({
      database: getDatabase(),
      workerId: "worker-rejection",
      workspaceRoot: join(temporaryDirectory, "workspaces"),
    });
    await worker.runOnce();
    const waiting = getRun(context, created.id);

    const rejected = decideApproval(context, waiting.approvals[0].id, { decision: "rejected", note: "Needs revision" });

    expect(rejected).toMatchObject({ status: "cancelled", executionPhase: "artifact_rejected" });
    expect(rejected.events.at(-1)).toMatchObject({
      type: "approval.rejected",
      message: "Prepared artifact rejected; the run closed without external execution",
      payload: {
        decisionScope: "prepared_artifact",
        externalActionPerformed: false,
      },
    });
  });

  it("uses expiring lease tokens to prevent two workers from persisting the same run", () => {
    const created = createRun(context, {
      projectId: "prj_test",
      workflowId: "wfl_test",
      input: "Build a safe draft",
      mode: "safe",
    });
    const database = getDatabase();
    const started = new Date("2026-08-22T00:00:00.000Z");
    const first = claimNextRun({
      workerId: "worker-one",
      leaseMs: 1_000,
      maxAttempts: 3,
      defaultRuntime: "mock",
      database,
      now: started,
    });
    expect(first?.id).toBe(created.id);
    expect(claimNextRun({
      workerId: "worker-two",
      leaseMs: 1_000,
      maxAttempts: 3,
      defaultRuntime: "mock",
      database,
      now: started,
    })).toBeNull();

    const recovered = claimNextRun({
      workerId: "worker-two",
      leaseMs: 1_000,
      maxAttempts: 3,
      defaultRuntime: "mock",
      database,
      now: new Date(started.getTime() + 1_001),
    });
    expect(recovered).toMatchObject({ id: created.id, workerId: "worker-two", attempt: 2 });
    expect(() => appendRunEvent(created.id, {
      type: "stale.write",
      source: "worker-one",
      message: "This must not be persisted",
    }, { database, leaseToken: first!.leaseToken })).toThrow(RunLeaseLostError);
  });

  it("requeues transient executor failures with bounded retry metadata", async () => {
    const created = createRun(context, {
      projectId: "prj_test",
      workflowId: "wfl_test",
      input: "Exercise the retry path",
      mode: "safe",
    });
    const worker = new RunWorker({
      database: getDatabase(),
      workerId: "worker-failure",
      workspaceRoot: join(temporaryDirectory, "workspaces"),
      maxAttempts: 2,
      retryBaseMs: 50,
      executor: async () => { throw new Error("Temporary gateway outage"); },
    });
    await worker.runOnce();

    const failedAttempt = getRun(context, created.id);
    expect(failedAttempt).toMatchObject({
      status: "queued",
      attempt: 1,
      failureCode: "ERROR",
      failureMessage: "Temporary gateway outage",
    });
    expect(failedAttempt.nextAttemptAt).toEqual(expect.any(String));
    expect(failedAttempt.events.at(-1)?.type).toBe("run.retry_scheduled");
  });

  it("cannot resolve an approval after its run leaves the waiting state", async () => {
    const created = createRun(context, {
      projectId: "prj_test",
      workflowId: "wfl_test",
      input: "Prepare an approval race test",
      mode: "sandbox",
    });
    const worker = new RunWorker({
      database: getDatabase(),
      workerId: "worker-approval-state",
      workspaceRoot: join(temporaryDirectory, "workspaces"),
    });
    await worker.runOnce();
    const waiting = getRun(context, created.id);
    const approvalId = waiting.approvals[0].id;
    getDatabase().prepare("UPDATE runs SET status = 'cancelled' WHERE id = ?").run(created.id);

    expect(() => decideApproval(context, approvalId, { decision: "approved", note: "Too late" }))
      .toThrowError(expect.objectContaining({ status: 409, code: "APPROVAL_RUN_NOT_WAITING" }));
    expect(getDatabase().prepare("SELECT status FROM approvals WHERE id = ?").get(approvalId))
      .toEqual({ status: "pending" });
  });
});

function seedTenant() {
  const database = getDatabase();
  const now = "2026-08-22T00:00:00.000Z";
  database.transaction(() => {
    database.prepare(
      "INSERT INTO users (id, email, password_hash, name, locale, created_at, updated_at) VALUES (?, ?, ?, ?, 'en', ?, ?)",
    ).run("usr_test", "owner@example.test", "not-used", "Owner", now, now);
    database.prepare(
      "INSERT INTO organizations (id, name, slug, plan, created_at, updated_at) VALUES (?, ?, ?, 'starter', ?, ?)",
    ).run("org_test", "Test Workspace", "test-workspace", now, now);
    database.prepare(
      "INSERT INTO memberships (user_id, organization_id, role, status, created_at) VALUES (?, ?, 'owner', 'active', ?)",
    ).run("usr_test", "org_test", now);
    database.prepare(
      `INSERT INTO projects
         (id, organization_id, created_by, name, summary, objective, stage, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 'ready', ?, ?)`,
    ).run("prj_test", "org_test", "usr_test", "Signal Desk", "Prepare reviewed customer responses", "Reduce response time safely", now, now);
    database.prepare(
      `INSERT INTO agents
         (id, project_id, name, role, goal, model, tools_json, guardrails_json, color, position, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, '[]', '["Approval before write"]', '#D8FF52', 0, ?, ?)`,
    ).run("agt_test", "prj_test", "Rune", "Operator", "Prepare a reviewable response", "balanced", now, now);
    database.prepare(
      `INSERT INTO workflows
         (id, project_id, name, status, version, definition_json, created_at, updated_at)
       VALUES (?, ?, ?, 'active', 1, ?, ?, ?)`,
    ).run("wfl_test", "prj_test", "Response workflow", JSON.stringify({
      trigger: "manual",
      steps: [{
        id: "prepare",
        name: "Prepare response",
        description: "Draft the response",
        agentId: "agt_test",
        needs: [],
        approval: "before_write",
        output: "Reviewed response",
      }],
    }), now, now);
  })();
}
