import type Database from "better-sqlite3";

import { createOpaqueToken, hashToken } from "@/lib/security/crypto";

const SESSION_DAYS = 30;

export interface SessionGrant {
  token: string;
  expiresAt: Date;
}

/**
 * Persist a session in the caller's transaction. Cookie delivery deliberately
 * lives in session.ts so invitation acceptance can commit all database state
 * atomically before touching the response cookie store.
 */
export function createSessionRecord(
  database: Database.Database,
  userId: string,
  organizationId: string,
  now = new Date(),
): SessionGrant {
  const expiresAt = new Date(now.getTime() + SESSION_DAYS * 24 * 60 * 60 * 1_000);
  const token = createOpaqueToken();

  const inserted = database
    .prepare(
      `INSERT INTO sessions (id, token_hash, user_id, organization_id, expires_at, last_seen_at, created_at)
       SELECT ?, ?, ?, ?, ?, ?, ?
       WHERE EXISTS (
         SELECT 1 FROM memberships
         WHERE user_id = ? AND organization_id = ? AND status = 'active'
       )`,
    )
    .run(
      crypto.randomUUID(),
      hashToken(token),
      userId,
      organizationId,
      expiresAt.toISOString(),
      now.toISOString(),
      now.toISOString(),
      userId,
      organizationId,
    );

  if (inserted.changes !== 1) {
    throw new Error("Cannot create a session without an active organization membership");
  }

  return { token, expiresAt };
}
