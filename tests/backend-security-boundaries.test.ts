import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { createSessionRecord } from "@/lib/auth/session-record";
import { closeDatabaseForTests, getDatabase } from "@/lib/db/database";
import {
  createProviderConfig,
  getProviderConfig,
  inviteMember,
  listPendingInvitations,
  updateMember,
  type TenantContext,
} from "@/lib/db/repositories";
import { assertActiveGatewayRun } from "@/lib/llm/gateway-authorization";
import type { GatewayTokenClaims } from "@/lib/llm/types";
import { hashToken } from "@/lib/security/crypto";

const owner: TenantContext = { organizationId: "org_a", actorId: "usr_owner_a", role: "owner" };
const viewer: TenantContext = { organizationId: "org_a", actorId: "usr_viewer_a", role: "viewer" };
let temporaryDirectory = "";
let previousDatabasePath: string | undefined;
let previousEncryptionKey: string | undefined;

beforeEach(() => {
  closeDatabaseForTests();
  temporaryDirectory = mkdtempSync(join(tmpdir(), "omniagent-security-test-"));
  previousDatabasePath = process.env.DATABASE_PATH;
  previousEncryptionKey = process.env.ENCRYPTION_KEY;
  process.env.DATABASE_PATH = join(temporaryDirectory, "security.sqlite");
  process.env.ENCRYPTION_KEY = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
  seedTenants();
});

afterEach(() => {
  closeDatabaseForTests();
  if (previousDatabasePath === undefined) delete process.env.DATABASE_PATH;
  else process.env.DATABASE_PATH = previousDatabasePath;
  if (previousEncryptionKey === undefined) delete process.env.ENCRYPTION_KEY;
  else process.env.ENCRYPTION_KEY = previousEncryptionKey;
  rmSync(temporaryDirectory, { recursive: true, force: true });
});

describe("tenant and credential boundaries", () => {
  it("keeps provider credentials write-only and enforces one tenant-scoped default", () => {
    const first = createProviderConfig(owner, {
      provider: "openai",
      label: "Primary",
      apiKey: "sk-secret-prefix-and-suffix",
      defaultModel: "gpt-test",
      enabled: true,
      isDefault: true,
    });
    expect(first).toMatchObject({ apiKeyMasked: "••••••••", hasApiKey: true, isDefault: true });
    expect(JSON.stringify(first)).not.toContain("prefix");
    expect(getProviderConfig({ ...owner, organizationId: "org_b", actorId: "usr_owner_b" }, first.id)).toBeNull();

    const second = createProviderConfig(owner, {
      provider: "openai",
      label: "Replacement",
      apiKey: "sk-another-secret",
      defaultModel: "gpt-test-2",
      enabled: true,
      isDefault: true,
    });
    expect(second.isDefault).toBe(true);
    expect(getDatabase().prepare(
      "SELECT COUNT(*) AS count FROM provider_configs WHERE organization_id = ? AND is_default = 1",
    ).get(owner.organizationId)).toEqual({ count: 1 });
    expect(() => getDatabase().prepare(
      "UPDATE provider_configs SET is_default = 1 WHERE id = ?",
    ).run(first.id)).toThrow();
  });

  it("hides pending invitations from viewers and enforces manager/last-owner rules below the route layer", () => {
    expect(listPendingInvitations(viewer)).toEqual([]);
    expect(() => inviteMember(viewer, { email: "new@example.test", role: "viewer" }))
      .toThrowError(expect.objectContaining({ status: 403, code: "INSUFFICIENT_ROLE" }));
    expect(() => updateMember(owner, { userId: owner.actorId, status: "suspended" }))
      .toThrowError(expect.objectContaining({ status: 409, code: "LAST_OWNER" }));
    expect(() => getDatabase().prepare(
      "UPDATE memberships SET status = 'suspended' WHERE user_id = ? AND organization_id = ?",
    ).run(owner.actorId, owner.organizationId)).toThrow("active owner");
    expect(updateMember(owner, { userId: "usr_owner_b", status: "suspended" })).toBeNull();
  });

  it("will not mint cross-organization sessions", () => {
    expect(() => createSessionRecord(getDatabase(), "usr_viewer_a", "org_b"))
      .toThrow("active organization membership");
    expect(getDatabase().prepare("SELECT COUNT(*) AS count FROM sessions").get()).toEqual({ count: 0 });
  });
});

describe("run-scoped gateway authorization", () => {
  it("binds gateway use to the current unexpired worker lease and tenant", () => {
    const now = new Date("2026-08-22T12:00:00.000Z");
    const leaseToken = "lease-token-one";
    const database = getDatabase();
    database.prepare(
      `INSERT INTO projects
         (id, organization_id, created_by, name, summary, objective, stage, created_at, updated_at)
       VALUES ('prj_gateway', 'org_a', 'usr_owner_a', 'Gateway', '', 'Test gateway scope', 'ready', ?, ?)`,
    ).run(now.toISOString(), now.toISOString());
    database.prepare(
      `INSERT INTO runs
         (id, project_id, created_by, status, mode, input, lease_token, lease_expires_at, created_at, updated_at)
       VALUES ('run_gateway', 'prj_gateway', 'usr_owner_a', 'running', 'safe', 'test', ?, ?, ?, ?)`,
    ).run(leaseToken, new Date(now.getTime() + 60_000).toISOString(), now.toISOString(), now.toISOString());

    const claims: GatewayTokenClaims = {
      version: 1,
      organizationId: "org_a",
      runId: "run_gateway",
      route: "codex-run",
      leaseTokenHash: hashToken(leaseToken),
      maxOutputTokens: 100,
      issuedAt: Math.floor(now.getTime() / 1_000),
      expiresAt: Math.floor(now.getTime() / 1_000) + 60,
    };
    expect(() => assertActiveGatewayRun(database, claims, now)).not.toThrow();
    expect(() => assertActiveGatewayRun(database, { ...claims, organizationId: "org_b" }, now)).toThrow("active run lease");
    database.prepare("UPDATE runs SET lease_token = 'replacement' WHERE id = 'run_gateway'").run();
    expect(() => assertActiveGatewayRun(database, claims, now)).toThrow("active run lease");
  });
});

function seedTenants() {
  const database = getDatabase();
  const now = "2026-08-22T00:00:00.000Z";
  database.transaction(() => {
    for (const [id, email, name] of [
      ["usr_owner_a", "owner-a@example.test", "Owner A"],
      ["usr_viewer_a", "viewer-a@example.test", "Viewer A"],
      ["usr_owner_b", "owner-b@example.test", "Owner B"],
    ]) {
      database.prepare(
        "INSERT INTO users (id, email, password_hash, name, locale, created_at, updated_at) VALUES (?, ?, 'unused', ?, 'en', ?, ?)",
      ).run(id, email, name, now, now);
    }
    database.prepare(
      "INSERT INTO organizations (id, name, slug, plan, created_at, updated_at) VALUES ('org_a', 'A', 'a', 'starter', ?, ?)",
    ).run(now, now);
    database.prepare(
      "INSERT INTO organizations (id, name, slug, plan, created_at, updated_at) VALUES ('org_b', 'B', 'b', 'starter', ?, ?)",
    ).run(now, now);
    database.prepare(
      "INSERT INTO memberships (user_id, organization_id, role, status, created_at) VALUES ('usr_owner_a', 'org_a', 'owner', 'active', ?)",
    ).run(now);
    database.prepare(
      "INSERT INTO memberships (user_id, organization_id, role, status, created_at) VALUES ('usr_viewer_a', 'org_a', 'viewer', 'active', ?)",
    ).run(now);
    database.prepare(
      "INSERT INTO memberships (user_id, organization_id, role, status, created_at) VALUES ('usr_owner_b', 'org_b', 'owner', 'active', ?)",
    ).run(now);
    database.prepare(
      `INSERT INTO invitations
         (id, organization_id, email, role, token_hash, expires_at, invited_by, created_at)
       VALUES ('inv_a', 'org_a', 'private-invite@example.test', 'viewer', ?, '2099-01-01T00:00:00.000Z', 'usr_owner_a', ?)`,
    ).run(hashToken("private-invitation-token"), now);
  })();
}
