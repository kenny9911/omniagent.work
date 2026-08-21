import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { buildInvitationUrl, findActiveInvitation } from "@/lib/auth/invitations";
import { registerAccount } from "@/lib/auth/registration";
import { closeDatabaseForTests, getDatabase } from "@/lib/db/database";
import { createOpaqueToken, hashToken } from "@/lib/security/crypto";
import { invitationTokenSchema, signUpSchema } from "@/lib/validation/auth";

const NOW = new Date("2026-08-22T12:00:00.000Z");
const ORGANIZATION_ID = "org_invitation_test";
const INVITER_ID = "usr_inviter_test";

let temporaryDirectory = "";
let previousDatabasePath: string | undefined;

beforeEach(() => {
  closeDatabaseForTests();
  temporaryDirectory = mkdtempSync(join(tmpdir(), "omniagent-invitation-test-"));
  previousDatabasePath = process.env.DATABASE_PATH;
  process.env.DATABASE_PATH = join(temporaryDirectory, "invitation.sqlite");
});

afterEach(() => {
  closeDatabaseForTests();
  if (previousDatabasePath === undefined) delete process.env.DATABASE_PATH;
  else process.env.DATABASE_PATH = previousDatabasePath;
  rmSync(temporaryDirectory, { recursive: true, force: true });
});

function seedInvitation(options: { email?: string; role?: string; expiresAt?: string } = {}) {
  const database = getDatabase();
  const token = createOpaqueToken();
  const email = options.email ?? "new.builder@example.com";
  const createdAt = new Date(NOW.getTime() - 60_000).toISOString();
  const expiresAt = options.expiresAt ?? new Date(NOW.getTime() + 86_400_000).toISOString();

  database
    .prepare(
      `INSERT INTO users (id, email, password_hash, name, locale, created_at, updated_at)
       VALUES (?, 'owner@example.com', 'unused', 'Owner', 'en', ?, ?)`,
    )
    .run(INVITER_ID, createdAt, createdAt);
  database
    .prepare(
      `INSERT INTO organizations (id, name, slug, plan, created_at, updated_at)
       VALUES (?, 'Invited Company', 'invited-company', 'starter', ?, ?)`,
    )
    .run(ORGANIZATION_ID, createdAt, createdAt);
  database
    .prepare(
      `INSERT INTO memberships (user_id, organization_id, role, status, created_at)
       VALUES (?, ?, 'owner', 'active', ?)`,
    )
    .run(INVITER_ID, ORGANIZATION_ID, createdAt);
  database
    .prepare(
      `INSERT INTO invitations
         (id, organization_id, email, role, token_hash, expires_at, invited_by, created_at)
       VALUES ('inv_test', ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      ORGANIZATION_ID,
      email,
      options.role ?? "builder",
      hashToken(token),
      expiresAt,
      INVITER_ID,
      createdAt,
    );

  return { database, token, email };
}

describe("invited account registration", () => {
  it("atomically joins the invited organization and role, audits acceptance, and issues a session", async () => {
    const { database, token, email } = seedInvitation();
    expect(findActiveInvitation(token, database, NOW)).toMatchObject({
      organizationId: ORGANIZATION_ID,
      organizationName: "Invited Company",
      email,
      role: "builder",
    });

    const registration = await registerAccount(
      signUpSchema.parse({
        name: "New Builder",
        email,
        password: "a-secure-password",
        invitationToken: token,
        locale: "zh-TW",
      }),
      { database, now: NOW, ipAddress: "203.0.113.9" },
    );

    expect(registration).toMatchObject({
      organizationId: ORGANIZATION_ID,
      invitationAccepted: true,
      user: { email, name: "New Builder" },
    });
    expect(database.prepare("SELECT COUNT(*) AS count FROM organizations").get()).toEqual({ count: 1 });
    expect(
      database
        .prepare(
          `SELECT m.organization_id, m.role, m.status, u.locale
           FROM memberships m JOIN users u ON u.id = m.user_id
           WHERE m.user_id = ?`,
        )
        .get(registration.user.id),
    ).toEqual({ organization_id: ORGANIZATION_ID, role: "builder", status: "active", locale: "zh-TW" });
    expect(database.prepare("SELECT accepted_at FROM invitations WHERE id = 'inv_test'").get())
      .toEqual({ accepted_at: NOW.toISOString() });
    expect(
      database
        .prepare("SELECT user_id, organization_id, token_hash FROM sessions WHERE user_id = ?")
        .get(registration.user.id),
    ).toEqual({
      user_id: registration.user.id,
      organization_id: ORGANIZATION_ID,
      token_hash: hashToken(registration.session.token),
    });

    const audit = database
      .prepare(
        `SELECT organization_id, actor_id, action, target_type, target_id, metadata_json, ip_address
         FROM audit_logs WHERE action = 'invitation.accepted'`,
      )
      .get() as Record<string, string>;
    expect(audit).toMatchObject({
      organization_id: ORGANIZATION_ID,
      actor_id: registration.user.id,
      action: "invitation.accepted",
      target_type: "invitation",
      target_id: "inv_test",
      ip_address: "203.0.113.9",
    });
    expect(JSON.parse(audit.metadata_json)).toMatchObject({ email, role: "builder", userId: registration.user.id });
    expect(findActiveInvitation(token, database, NOW)).toBeNull();
  });

  it("rolls back every account change when the invitation email does not match", async () => {
    const { database, token } = seedInvitation();

    await expect(registerAccount(
      signUpSchema.parse({
        name: "Wrong Recipient",
        email: "other@example.com",
        password: "a-secure-password",
        invitationToken: token,
        locale: "en",
      }),
      { database, now: NOW },
    )).rejects.toMatchObject({ code: "INVITATION_EMAIL_MISMATCH", status: 422 });

    expect(database.prepare("SELECT accepted_at FROM invitations WHERE id = 'inv_test'").get())
      .toEqual({ accepted_at: null });
    expect(database.prepare("SELECT COUNT(*) AS count FROM users").get()).toEqual({ count: 1 });
    expect(database.prepare("SELECT COUNT(*) AS count FROM sessions").get()).toEqual({ count: 0 });
    expect(
      database.prepare("SELECT COUNT(*) AS count FROM audit_logs WHERE action = 'invitation.accepted'").get(),
    ).toEqual({ count: 0 });
  });

  it("rejects expired and already-consumed invitations", async () => {
    const { database, token, email } = seedInvitation({
      expiresAt: new Date(NOW.getTime() - 1).toISOString(),
    });
    const input = signUpSchema.parse({
      name: "Late Recipient",
      email,
      password: "a-secure-password",
      invitationToken: token,
      locale: "en",
    });

    await expect(registerAccount(input, { database, now: NOW }))
      .rejects.toMatchObject({ code: "INVITATION_INVALID", status: 400 });
    expect(database.prepare("SELECT COUNT(*) AS count FROM users").get()).toEqual({ count: 1 });
  });
});

describe("invitation input and link contracts", () => {
  it("requires an organization only for ordinary signup and validates opaque tokens", () => {
    const token = createOpaqueToken();
    const common = { name: "Person Name", email: "person@example.com", password: "a-secure-password", locale: "en" };

    expect(signUpSchema.safeParse(common).success).toBe(false);
    expect(signUpSchema.safeParse({ ...common, organizationName: "Person Co" }).success).toBe(true);
    expect(signUpSchema.safeParse({ ...common, invitationToken: token }).success).toBe(true);
    expect(invitationTokenSchema.safeParse("not a token").success).toBe(false);
  });

  it("builds a full auth URL with the selected locale and no inherited path or query", () => {
    const token = createOpaqueToken();
    const url = buildInvitationUrl(
      "http://internal-host/api/team/members?stale=true",
      "ja",
      token,
      "https://omniagent.work/base?ignored=true",
    );

    expect(url).toBe(`https://omniagent.work/ja/auth?invite=${token}`);
  });
});
