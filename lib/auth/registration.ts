import type Database from "better-sqlite3";

import { getDatabase } from "@/lib/db/database";
import { findActiveInvitation } from "@/lib/auth/invitations";
import { createSessionRecord, type SessionGrant } from "@/lib/auth/session-record";
import { HttpError } from "@/lib/http";
import { hashPassword } from "@/lib/security/crypto";
import type { SignUpInput } from "@/lib/validation/auth";

interface RegistrationOptions {
  database?: Database.Database;
  now?: Date;
  ipAddress?: string | null;
}

export interface RegistrationResult {
  user: { id: string; email: string; name: string };
  organizationId: string;
  invitationAccepted: boolean;
  session: SessionGrant;
}

function slugify(value: string) {
  const base = value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "") || "workspace";
  return `${base}-${crypto.randomUUID().slice(0, 6)}`;
}

function assertEmailAvailable(database: Database.Database, email: string) {
  const existing = database.prepare("SELECT id FROM users WHERE email = ?").get(email);
  if (existing) throw new HttpError(409, "An account with this email already exists", "EMAIL_EXISTS");
}

export async function registerAccount(
  input: SignUpInput,
  options: RegistrationOptions = {},
): Promise<RegistrationResult> {
  const database = options.database ?? getDatabase();
  const now = options.now ?? new Date();
  const nowIso = now.toISOString();
  const passwordHash = await hashPassword(input.password);

  const transaction = database.transaction((): RegistrationResult => {
    if (input.invitationToken) {
      const invitation = findActiveInvitation(input.invitationToken, database, now);
      if (!invitation) {
        throw new HttpError(
          400,
          "This invitation is invalid or no longer available",
          "INVITATION_INVALID",
        );
      }
      if (invitation.email.toLowerCase() !== input.email.toLowerCase()) {
        throw new HttpError(
          422,
          "Use the email address this invitation was sent to",
          "INVITATION_EMAIL_MISMATCH",
        );
      }
      assertEmailAvailable(database, input.email);

      const userId = crypto.randomUUID();
      database
        .prepare(
          `INSERT INTO users (id, email, password_hash, name, locale, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(userId, input.email, passwordHash, input.name, input.locale, nowIso, nowIso);
      database
        .prepare(
          `INSERT INTO memberships (user_id, organization_id, role, status, created_at)
           VALUES (?, ?, ?, 'active', ?)`,
        )
        .run(userId, invitation.organizationId, invitation.role, nowIso);

      const accepted = database
        .prepare(
          `UPDATE invitations SET accepted_at = ?
           WHERE id = ? AND accepted_at IS NULL AND expires_at > ?`,
        )
        .run(nowIso, invitation.id, nowIso);
      if (accepted.changes !== 1) {
        throw new HttpError(
          409,
          "This invitation was already accepted",
          "INVITATION_ALREADY_ACCEPTED",
        );
      }

      database
        .prepare(
          `INSERT INTO audit_logs
             (id, organization_id, actor_id, action, target_type, target_id, metadata_json, ip_address, created_at)
           VALUES (?, ?, ?, 'invitation.accepted', 'invitation', ?, ?, ?, ?)`,
        )
        .run(
          crypto.randomUUID(),
          invitation.organizationId,
          userId,
          invitation.id,
          JSON.stringify({ email: input.email, role: invitation.role, userId, invitedBy: invitation.invitedBy }),
          options.ipAddress ?? null,
          nowIso,
        );

      return {
        user: { id: userId, email: input.email, name: input.name },
        organizationId: invitation.organizationId,
        invitationAccepted: true,
        session: createSessionRecord(database, userId, invitation.organizationId, now),
      };
    }

    assertEmailAvailable(database, input.email);
    if (!input.organizationName) {
      throw new HttpError(422, "Organization name is required", "ORGANIZATION_REQUIRED");
    }

    const userId = crypto.randomUUID();
    const organizationId = crypto.randomUUID();
    database
      .prepare(
        `INSERT INTO users (id, email, password_hash, name, locale, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(userId, input.email, passwordHash, input.name, input.locale, nowIso, nowIso);
    database
      .prepare(
        `INSERT INTO organizations (id, name, slug, plan, created_at, updated_at)
         VALUES (?, ?, ?, 'starter', ?, ?)`,
      )
      .run(organizationId, input.organizationName, slugify(input.organizationName), nowIso, nowIso);
    database
      .prepare(
        `INSERT INTO memberships (user_id, organization_id, role, status, created_at)
         VALUES (?, ?, 'owner', 'active', ?)`,
      )
      .run(userId, organizationId, nowIso);
    database
      .prepare(
        `INSERT INTO audit_logs
           (id, organization_id, actor_id, action, target_type, target_id, metadata_json, ip_address, created_at)
         VALUES (?, ?, ?, 'organization.created', 'organization', ?, '{}', ?, ?)`,
      )
      .run(crypto.randomUUID(), organizationId, userId, organizationId, options.ipAddress ?? null, nowIso);

    return {
      user: { id: userId, email: input.email, name: input.name },
      organizationId,
      invitationAccepted: false,
      session: createSessionRecord(database, userId, organizationId, now),
    };
  });

  return transaction.immediate();
}
