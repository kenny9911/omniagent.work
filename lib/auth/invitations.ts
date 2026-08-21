import type Database from "better-sqlite3";

import { getDatabase } from "@/lib/db/database";
import type { OrgRole } from "@/lib/domain";
import type { Locale } from "@/lib/i18n/config";
import { hashToken } from "@/lib/security/crypto";

interface InvitationRow {
  id: string;
  organization_id: string;
  organization_name: string;
  email: string;
  role: string;
  expires_at: string;
  invited_by: string;
}

export interface SignupInvitation {
  id: string;
  organizationId: string;
  organizationName: string;
  email: string;
  role: OrgRole;
  expiresAt: string;
  invitedBy: string;
}

const ORG_ROLES = new Set<OrgRole>(["owner", "admin", "builder", "viewer"]);

function isOrgRole(value: string): value is OrgRole {
  return ORG_ROLES.has(value as OrgRole);
}

export function findActiveInvitation(
  token: string,
  database: Database.Database = getDatabase(),
  now = new Date(),
): SignupInvitation | null {
  const row = database
    .prepare(
      `SELECT i.id, i.organization_id, o.name AS organization_name, i.email, i.role,
              i.expires_at, i.invited_by
       FROM invitations i
       JOIN organizations o ON o.id = i.organization_id
       WHERE i.token_hash = ? AND i.accepted_at IS NULL AND i.expires_at > ?`,
    )
    .get(hashToken(token), now.toISOString()) as InvitationRow | undefined;

  if (!row || !isOrgRole(row.role)) return null;
  return {
    id: row.id,
    organizationId: row.organization_id,
    organizationName: row.organization_name,
    email: row.email,
    role: row.role,
    expiresAt: row.expires_at,
    invitedBy: row.invited_by,
  };
}

export function buildInvitationUrl(
  requestUrl: string,
  locale: Locale,
  token: string,
  configuredAppUrl = process.env.APP_URL,
) {
  const baseUrl = new URL(configuredAppUrl ?? new URL(requestUrl).origin);
  if (baseUrl.protocol !== "https:" && baseUrl.protocol !== "http:") {
    throw new Error("APP_URL must use http or https");
  }
  baseUrl.pathname = `/${locale}/auth`;
  baseUrl.search = "";
  baseUrl.hash = "";
  baseUrl.searchParams.set("invite", token);
  return baseUrl.toString();
}
