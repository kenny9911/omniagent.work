import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({
  user: {
    id: "usr_api_owner",
    email: "owner@example.com",
    name: "API Owner",
    locale: "en",
    organizationId: "org_api_test",
    organizationName: "API Company",
    role: "owner" as const,
  },
  requireSession: vi.fn(),
  setSessionCookie: vi.fn(),
}));

vi.mock("@/lib/auth/session", () => ({
  requireSession: auth.requireSession,
  setSessionCookie: auth.setSessionCookie,
}));
vi.mock("server-only", () => ({}));

import { POST as signUp } from "@/app/api/auth/sign-up/route";
import { POST as inviteMember } from "@/app/api/team/members/route";
import { closeDatabaseForTests, getDatabase } from "@/lib/db/database";

let temporaryDirectory = "";
let previousDatabasePath: string | undefined;
let previousAppUrl: string | undefined;

beforeEach(() => {
  closeDatabaseForTests();
  temporaryDirectory = mkdtempSync(join(tmpdir(), "omniagent-invitation-api-test-"));
  previousDatabasePath = process.env.DATABASE_PATH;
  previousAppUrl = process.env.APP_URL;
  process.env.DATABASE_PATH = join(temporaryDirectory, "invitation-api.sqlite");
  process.env.APP_URL = "https://omniagent.work";
  auth.requireSession.mockResolvedValue(auth.user);
  auth.setSessionCookie.mockResolvedValue(undefined);
  seedOrganization();
});

afterEach(() => {
  closeDatabaseForTests();
  vi.clearAllMocks();
  if (previousDatabasePath === undefined) delete process.env.DATABASE_PATH;
  else process.env.DATABASE_PATH = previousDatabasePath;
  if (previousAppUrl === undefined) delete process.env.APP_URL;
  else process.env.APP_URL = previousAppUrl;
  rmSync(temporaryDirectory, { recursive: true, force: true });
});

function seedOrganization() {
  const database = getDatabase();
  const now = new Date().toISOString();
  database
    .prepare(
      `INSERT INTO users (id, email, password_hash, name, locale, created_at, updated_at)
       VALUES (?, ?, 'unused', ?, 'en', ?, ?)`,
    )
    .run(auth.user.id, auth.user.email, auth.user.name, now, now);
  database
    .prepare(
      `INSERT INTO organizations (id, name, slug, plan, created_at, updated_at)
       VALUES (?, ?, 'api-company', 'starter', ?, ?)`,
    )
    .run(auth.user.organizationId, auth.user.organizationName, now, now);
  database
    .prepare(
      `INSERT INTO memberships (user_id, organization_id, role, status, created_at)
       VALUES (?, ?, 'owner', 'active', ?)`,
    )
    .run(auth.user.id, auth.user.organizationId, now);
}

function apiRequest(path: string, body: Record<string, unknown>) {
  return new Request(`https://omniagent.work${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      host: "omniagent.work",
      origin: "https://omniagent.work",
    },
    body: JSON.stringify(body),
  });
}

describe("invitation acceptance API path", () => {
  it("copies a localized URL and uses it to create the invited account and session", async () => {
    const inviteResponse = await inviteMember(apiRequest("/api/team/members", {
      email: "new.api.builder@example.com",
      role: "builder",
      locale: "ja",
    }));
    expect(inviteResponse.status).toBe(201);
    const inviteBody = await inviteResponse.json() as {
      result: {
        kind: string;
        invitation: { id: string; email: string; role: string };
        invitationUrl: string;
        invitationToken?: string;
      };
    };
    expect(inviteBody.result).toMatchObject({
      kind: "invitation",
      invitation: { email: "new.api.builder@example.com", role: "builder" },
    });
    expect(inviteBody.result).not.toHaveProperty("invitationToken");
    const invitationUrl = new URL(inviteBody.result.invitationUrl);
    expect(invitationUrl.origin).toBe("https://omniagent.work");
    expect(invitationUrl.pathname).toBe("/ja/auth");
    const invitationToken = invitationUrl.searchParams.get("invite");
    expect(invitationToken).toEqual(expect.any(String));

    const signUpResponse = await signUp(apiRequest("/api/auth/sign-up", {
      name: "New API Builder",
      email: "new.api.builder@example.com",
      password: "a-secure-password",
      invitationToken,
      locale: "ja",
    }));
    expect(signUpResponse.status).toBe(201);
    const signUpBody = await signUpResponse.json() as {
      user: { id: string; email: string };
      organizationId: string;
      invitationAccepted: boolean;
    };
    expect(signUpBody).toMatchObject({
      user: { email: "new.api.builder@example.com" },
      organizationId: auth.user.organizationId,
      invitationAccepted: true,
    });
    expect(auth.setSessionCookie).toHaveBeenCalledOnce();

    const database = getDatabase();
    expect(
      database
        .prepare("SELECT organization_id, role FROM memberships WHERE user_id = ?")
        .get(signUpBody.user.id),
    ).toEqual({ organization_id: auth.user.organizationId, role: "builder" });
    expect(database.prepare("SELECT COUNT(*) AS count FROM organizations").get()).toEqual({ count: 1 });
    expect(database.prepare("SELECT COUNT(*) AS count FROM sessions WHERE user_id = ?").get(signUpBody.user.id))
      .toEqual({ count: 1 });
    expect(database.prepare("SELECT accepted_at FROM invitations WHERE id = ?").get(inviteBody.result.invitation.id))
      .toMatchObject({ accepted_at: expect.any(String) });
    expect(
      database.prepare("SELECT COUNT(*) AS count FROM audit_logs WHERE action = 'invitation.accepted'").get(),
    ).toEqual({ count: 1 });
  });

  it("keeps the direct-membership behavior for an existing user", async () => {
    const database = getDatabase();
    const now = new Date().toISOString();
    database
      .prepare(
        `INSERT INTO users (id, email, password_hash, name, locale, created_at, updated_at)
         VALUES ('usr_existing', 'existing@example.com', 'unused', 'Existing User', 'en', ?, ?)`,
      )
      .run(now, now);

    const response = await inviteMember(apiRequest("/api/team/members", {
      email: "existing@example.com",
      role: "viewer",
      locale: "zh-CN",
    }));
    expect(response.status).toBe(201);
    const body = await response.json() as { result: { kind: string; member?: { id: string; role: string } } };
    expect(body.result).toMatchObject({ kind: "member", member: { id: "usr_existing", role: "viewer" } });
    expect(database.prepare("SELECT COUNT(*) AS count FROM invitations").get()).toEqual({ count: 0 });
  });
});
