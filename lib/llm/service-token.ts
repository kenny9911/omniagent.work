import { createHmac, timingSafeEqual } from "node:crypto";
import type { GatewayTokenClaims } from "@/lib/llm/types";

const TOKEN_PREFIX = "oagw_";
const MAX_TOKEN_TTL_SECONDS = 24 * 60 * 60;
const CLOCK_SKEW_SECONDS = 60;

function key() {
  const configured = process.env.LLM_GATEWAY_TOKEN_SECRET;
  if (process.env.NODE_ENV === "production") {
    if (!configured) throw new Error("LLM_GATEWAY_TOKEN_SECRET is required");
    if (Buffer.byteLength(configured) < 32) {
      throw new Error("LLM_GATEWAY_TOKEN_SECRET must contain at least 32 bytes");
    }
    return configured;
  }
  return configured ?? process.env.SESSION_SECRET ?? "omniagent-local-gateway-token";
}

function sign(payload: string) {
  return createHmac("sha256", key()).update(payload).digest("base64url");
}

function invalidToken(message: string): never {
  throw new Error(`Invalid gateway token: ${message}`);
}

function validateClaims(value: unknown, nowSeconds: number): GatewayTokenClaims {
  if (!value || typeof value !== "object" || Array.isArray(value)) invalidToken("claims are malformed");
  const claims = value as Record<string, unknown>;
  if (
    claims.version !== 1
    || typeof claims.organizationId !== "string" || claims.organizationId.length < 1 || claims.organizationId.length > 200
    || typeof claims.runId !== "string" || claims.runId.length < 1 || claims.runId.length > 200
    || claims.route !== "codex-run"
    || typeof claims.leaseTokenHash !== "string" || !/^[a-f\d]{64}$/i.test(claims.leaseTokenHash)
    || !Number.isSafeInteger(claims.maxOutputTokens) || (claims.maxOutputTokens as number) < 1 || (claims.maxOutputTokens as number) > 1_000_000
    || !Number.isSafeInteger(claims.issuedAt)
    || !Number.isSafeInteger(claims.expiresAt)
  ) {
    invalidToken("claims are malformed");
  }
  const issuedAt = claims.issuedAt as number;
  const expiresAt = claims.expiresAt as number;
  if (issuedAt > nowSeconds + CLOCK_SKEW_SECONDS) invalidToken("issued-at time is in the future");
  if (expiresAt <= nowSeconds) throw new Error("Gateway token expired");
  if (expiresAt <= issuedAt || expiresAt - issuedAt > MAX_TOKEN_TTL_SECONDS) {
    invalidToken("lifetime is not allowed");
  }
  return claims as unknown as GatewayTokenClaims;
}

export function createGatewayToken(
  claims: Omit<GatewayTokenClaims, "version" | "issuedAt">,
  now = new Date(),
) {
  const completeClaims = {
    ...claims,
    version: 1,
    issuedAt: Math.floor(now.getTime() / 1_000),
  } satisfies GatewayTokenClaims;
  validateClaims(completeClaims, completeClaims.issuedAt);
  const payload = Buffer.from(JSON.stringify(completeClaims)).toString("base64url");
  return `${TOKEN_PREFIX}${payload}.${sign(payload)}`;
}

export function verifyGatewayToken(token: string, now = new Date()): GatewayTokenClaims {
  if (!token.startsWith(TOKEN_PREFIX)) invalidToken("prefix is missing");
  const parts = token.slice(TOKEN_PREFIX.length).split(".");
  if (parts.length !== 2) invalidToken("format is malformed");
  const [payload, signature] = parts;
  if (!payload || !signature || !/^[A-Za-z0-9_-]+$/.test(payload) || !/^[A-Za-z0-9_-]+$/.test(signature)) {
    invalidToken("format is malformed");
  }
  const expected = Buffer.from(sign(payload), "base64url");
  const actual = Buffer.from(signature, "base64url");
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
    invalidToken("signature does not match");
  }
  let decoded: unknown;
  try {
    decoded = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  } catch {
    invalidToken("claims are malformed");
  }
  const claims = validateClaims(decoded, Math.floor(now.getTime() / 1_000));
  return claims;
}
