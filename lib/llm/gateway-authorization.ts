import type Database from "better-sqlite3";

import type { GatewayTokenClaims } from "@/lib/llm/types";
import { hashToken } from "@/lib/security/crypto";

interface GatewayRunRow {
  status: string;
  lease_token: string | null;
  lease_expires_at: string | null;
}

export function assertActiveGatewayRun(
  database: Database.Database,
  claims: GatewayTokenClaims,
  now = new Date(),
) {
  const run = database
    .prepare(
      `SELECT r.status, r.lease_token, r.lease_expires_at
       FROM runs r
       JOIN projects p ON p.id = r.project_id
       WHERE r.id = ? AND p.organization_id = ?`,
    )
    .get(claims.runId, claims.organizationId) as GatewayRunRow | undefined;

  const activeLease = run?.lease_token
    && run.lease_expires_at
    && (run.status === "planning" || run.status === "running")
    && run.lease_expires_at > now.toISOString()
    && hashToken(run.lease_token) === claims.leaseTokenHash;
  if (!activeLease) throw new Error("Gateway token is not authorized for an active run lease");
}
