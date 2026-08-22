import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { closeDatabaseForTests, getDatabase } from "@/lib/db/database";
import { createProject, type TenantContext } from "@/lib/db/repositories";
import { claimNextRun } from "@/lib/services/run-queue";
import { buildRuntimePrompt } from "@/lib/services/run-worker";
import { createRun } from "@/lib/services/runs";
import { createProjectSchema } from "@/lib/validation/project";

const context: TenantContext = {
  organizationId: "org_workflow_contract",
  actorId: "usr_workflow_contract",
  role: "owner",
};

let temporaryDirectory = "";
let previousDatabasePath: string | undefined;
let previousRuntime: string | undefined;

beforeEach(() => {
  closeDatabaseForTests();
  temporaryDirectory = mkdtempSync(join(tmpdir(), "omniagent-workflow-contract-"));
  previousDatabasePath = process.env.DATABASE_PATH;
  previousRuntime = process.env.AGENT_RUNTIME;
  process.env.DATABASE_PATH = join(temporaryDirectory, "workflow.sqlite");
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

describe("workflow contract", () => {
  it("accepts persisted clarification decisions without the old 160-character mismatch", () => {
    const parsed = createProjectSchema.safeParse({
      name: "Clarified workflow",
      objective: "Prepare a reviewable workflow after collecting material business decisions.",
      brief: {
        assumptions: [`Which prepared artifacts require human sign-off?: ${"a".repeat(500)}`],
      },
    });

    expect(parsed.success).toBe(true);
  });

  it("persists acceptance criteria and includes them in the durable runtime context", () => {
    const acceptanceTests = [
      "The evidence pack cites every material recommendation",
      "No external record is changed during preparation",
      "The prepared artifact addresses the requested outcome",
    ];
    const input = createProjectSchema.parse({
      name: "Renewal signal workflow",
      summary: "Prepare a reviewable renewal-risk response",
      objective: "Prepare a cited response to a renewal-risk signal without taking external action.",
      stage: "ready",
      agents: [{
        id: "agent_1",
        name: "Researcher",
        role: "Evidence researcher",
        goal: "Prepare a cited evidence pack",
      }],
      workflow: {
        name: "Renewal response preparation",
        status: "active",
        version: 1,
        trigger: "schedule",
        acceptanceTests,
        steps: [{
          id: "step_1",
          name: "Prepare evidence",
          description: "Gather evidence and prepare a reviewable response.",
          agentId: "agent_1",
          needs: [],
          approval: "none",
          output: "Cited response draft",
        }],
      },
    });

    const project = createProject(context, input);
    expect(project.workflows[0].definition).toMatchObject({
      trigger: "schedule",
      acceptanceTests,
    });

    const stored = getDatabase()
      .prepare("SELECT definition_json FROM workflows WHERE id = ?")
      .get(project.workflows[0].id) as { definition_json: string };
    expect(JSON.parse(stored.definition_json)).toMatchObject({ acceptanceTests });

    const run = createRun(context, {
      projectId: project.id,
      workflowId: project.workflows[0].id,
      input: "Prepare the renewal-risk response",
      mode: "sandbox",
    });
    const claim = claimNextRun({
      workerId: "workflow-contract-worker",
      leaseMs: 5_000,
      maxAttempts: 3,
      defaultRuntime: "mock",
      database: getDatabase(),
    });

    expect(claim).toMatchObject({ id: run.id });
    expect(claim?.workflowDefinition?.acceptanceTests).toEqual(acceptanceTests);
    const prompt = buildRuntimePrompt(claim!);
    for (const criterion of acceptanceTests) expect(prompt).toContain(criterion);
    expect(prompt).toContain("planning metadata only");
    expect(prompt).toContain("do not claim an automatic pass/fail evaluation");
  });

  it("keeps default projects and live runtime prompts scoped to artifact preparation", () => {
    const project = createProject(context, createProjectSchema.parse({
      name: "Default preparation workflow",
      objective: "Prepare a reviewable implementation artifact for an operator.",
    }));
    const persistedContract = JSON.stringify({
      brief: project.brief,
      agents: project.agents,
      workflows: project.workflows,
    });

    expect(project.brief?.approvalPolicy).toContain("never authorizes external execution");
    expect(persistedContract).toContain("External writes are unavailable");
    expect(persistedContract).not.toMatch(/require (human )?approval before external writes/i);

    const run = createRun(context, {
      projectId: project.id,
      workflowId: project.workflows[0].id,
      input: "Prepare the implementation artifact",
      mode: "live",
    });
    const claim = claimNextRun({
      workerId: "artifact-boundary-worker",
      leaseMs: 5_000,
      maxAttempts: 3,
      defaultRuntime: "mock",
      database: getDatabase(),
    });
    expect(claim).toMatchObject({ id: run.id, mode: "live" });

    try {
      vi.stubEnv("RUN_LIVE_NETWORK_ACCESS", "true");
      const prompt = buildRuntimePrompt(claim!);
      expect(prompt).toContain("External writes and consequential actions are unavailable");
      expect(prompt).toContain("artifact acceptance never authorizes it");
      expect(prompt).not.toContain("present them for human approval");
      expect(prompt).not.toContain("action that requires approval");
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

function seedTenant() {
  const database = getDatabase();
  const now = "2026-08-23T00:00:00.000Z";
  database.transaction(() => {
    database.prepare(
      "INSERT INTO users (id, email, password_hash, name, locale, created_at, updated_at) VALUES (?, ?, ?, ?, 'en', ?, ?)",
    ).run(context.actorId, "workflow-contract@example.test", "not-used", "Workflow Owner", now, now);
    database.prepare(
      "INSERT INTO organizations (id, name, slug, plan, created_at, updated_at) VALUES (?, ?, ?, 'starter', ?, ?)",
    ).run(context.organizationId, "Workflow Contract", "workflow-contract", now, now);
    database.prepare(
      "INSERT INTO memberships (user_id, organization_id, role, status, created_at) VALUES (?, ?, 'owner', 'active', ?)",
    ).run(context.actorId, context.organizationId, now);
  })();
}
