import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getDatabase } from "@/lib/db/database";
import type { OrgRole, SessionUser } from "@/lib/domain";
import { hashToken } from "@/lib/security/crypto";
import { seedDemoData } from "@/lib/db/seed";
import { createSessionRecord, type SessionGrant } from "@/lib/auth/session-record";

export const SESSION_COOKIE = "omniagent_session";
const SESSION_LAST_SEEN_REFRESH_MS = 5 * 60 * 1_000;

interface SessionRow {
  id: string;
  user_id: string;
  organization_id: string;
  expires_at: string;
  email: string;
  name: string;
  locale: string;
  organization_name: string;
  role: OrgRole;
  last_seen_at: string;
}

export function isDemoModeEnabled() {
  const configured = process.env.OMNIAGENT_DEMO_MODE;
  if (configured !== undefined) return configured === "true";
  return process.env.NODE_ENV !== "production";
}

export async function createSession(userId: string, organizationId: string) {
  const session = createSessionRecord(getDatabase(), userId, organizationId);
  await setSessionCookie(session);
  return session.token;
}

export async function setSessionCookie(session: SessionGrant) {
  const cookieStore = await cookies();
  cookieStore.set(SESSION_COOKIE, session.token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    expires: session.expiresAt,
  });
}

export async function destroySession() {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE)?.value;
  if (token) getDatabase().prepare("DELETE FROM sessions WHERE token_hash = ?").run(hashToken(token));
  cookieStore.delete(SESSION_COOKIE);
}

function mapSession(row: SessionRow): SessionUser {
  return {
    id: row.user_id,
    email: row.email,
    name: row.name,
    locale: row.locale,
    organizationId: row.organization_id,
    organizationName: row.organization_name,
    role: row.role,
  };
}

async function demoSessionUser(): Promise<SessionUser | null> {
  if (!isDemoModeEnabled()) return null;
  await seedDemoData();
  const row = getDatabase()
    .prepare(
      `SELECT u.id AS user_id, u.email, u.name, u.locale,
              o.id AS organization_id, o.name AS organization_name, m.role,
              '' AS id, '' AS expires_at
       FROM users u
       JOIN memberships m ON m.user_id = u.id
       JOIN organizations o ON o.id = m.organization_id
       WHERE u.email = 'demo@omniagent.work'`,
    )
    .get() as SessionRow | undefined;
  return row ? mapSession(row) : null;
}

export async function getSessionUser(options: { allowDemo?: boolean } = {}) {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE)?.value;
  if (!token) return options.allowDemo ? demoSessionUser() : null;

  const now = new Date().toISOString();
  const row = getDatabase()
    .prepare(
      `SELECT s.id, s.user_id, s.organization_id, s.expires_at,
              s.last_seen_at, u.email, u.name, u.locale, o.name AS organization_name, m.role
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       JOIN organizations o ON o.id = s.organization_id
       JOIN memberships m ON m.user_id = s.user_id AND m.organization_id = s.organization_id
       WHERE s.token_hash = ? AND s.expires_at > ? AND m.status = 'active'`,
    )
    .get(hashToken(token), now) as SessionRow | undefined;

  if (!row) {
    cookieStore.delete(SESSION_COOKIE);
    return options.allowDemo ? demoSessionUser() : null;
  }

  const lastSeenAt = Date.parse(row.last_seen_at);
  if (!Number.isFinite(lastSeenAt) || Date.now() - lastSeenAt >= SESSION_LAST_SEEN_REFRESH_MS) {
    getDatabase()
      .prepare("UPDATE sessions SET last_seen_at = ? WHERE id = ? AND last_seen_at = ?")
      .run(now, row.id, row.last_seen_at);
  }
  return mapSession(row);
}

export async function requireSession(options: { allowDemo?: boolean } = { allowDemo: true }) {
  const user = await getSessionUser(options);
  if (!user) throw new Error("UNAUTHORIZED");
  return user;
}

export async function requirePageSession(locale: string) {
  const user = await getSessionUser({ allowDemo: true });
  if (!user) redirect(`/${locale}/auth`);
  return user;
}

export function canManageOrganization(role: OrgRole) {
  return role === "owner" || role === "admin";
}
