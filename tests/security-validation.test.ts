import { afterEach, describe, expect, it } from "vitest";

import { validateProviderBaseUrl } from "../lib/llm/gateway";
import { createGatewayToken, verifyGatewayToken } from "../lib/llm/service-token";
import { assertTrustedOrigin } from "../lib/http";
import { decryptSecret, encryptSecret, hashPassword, verifyPassword } from "../lib/security/crypto";
import { createProjectSchema, providerCreateSchema } from "../lib/validation/project";

const originalEncryptionKey = process.env.ENCRYPTION_KEY;
const originalGatewaySecret = process.env.LLM_GATEWAY_TOKEN_SECRET;
const originalAppUrl = process.env.APP_URL;

afterEach(() => {
  if (originalEncryptionKey === undefined) delete process.env.ENCRYPTION_KEY;
  else process.env.ENCRYPTION_KEY = originalEncryptionKey;
  if (originalGatewaySecret === undefined) delete process.env.LLM_GATEWAY_TOKEN_SECRET;
  else process.env.LLM_GATEWAY_TOKEN_SECRET = originalGatewaySecret;
  if (originalAppUrl === undefined) delete process.env.APP_URL;
  else process.env.APP_URL = originalAppUrl;
});

describe("credential protection", () => {
  it("hashes passwords and rejects the wrong password", async () => {
    const stored = await hashPassword("a-long-local-password");
    expect(stored).not.toContain("a-long-local-password");
    await expect(verifyPassword("a-long-local-password", stored)).resolves.toBe(true);
    await expect(verifyPassword("not-the-password", stored)).resolves.toBe(false);
  });

  it("encrypts provider secrets with authenticated encryption", () => {
    process.env.ENCRYPTION_KEY = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
    const encrypted = encryptSecret("sk-private-provider-key");
    expect(encrypted).not.toContain("sk-private-provider-key");
    expect(decryptSecret(encrypted)).toBe("sk-private-provider-key");
    const parts = encrypted.split(".");
    parts[3] = `${parts[3].startsWith("A") ? "B" : "A"}${parts[3].slice(1)}`;
    expect(() => decryptSecret(parts.join("."))).toThrow();
  });
});

describe("run-scoped gateway tokens", () => {
  it("round trips signed claims and rejects tampering", () => {
    process.env.LLM_GATEWAY_TOKEN_SECRET = "test-only-gateway-signing-secret-with-32-bytes";
    const token = createGatewayToken({
      organizationId: "org_1",
      runId: "run_1",
      route: "codex-run",
      leaseTokenHash: "a".repeat(64),
      maxOutputTokens: 4_000,
      expiresAt: Math.floor(Date.now() / 1_000) + 60,
    });
    expect(verifyGatewayToken(token)).toMatchObject({ organizationId: "org_1", runId: "run_1", version: 1 });
    expect(token).toMatch(/^oagw_/);
    expect(() => verifyGatewayToken(`${token.slice(0, -1)}x`)).toThrow("signature");
  });

  it("rejects expired tokens", () => {
    process.env.LLM_GATEWAY_TOKEN_SECRET = "test-only-gateway-signing-secret-with-32-bytes";
    const expiresAt = Math.floor(Date.now() / 1_000) - 1;
    const token = createGatewayToken({
      organizationId: "org_1",
      runId: "run_1",
      route: "codex-run",
      leaseTokenHash: "a".repeat(64),
      maxOutputTokens: 100,
      expiresAt,
    }, new Date((expiresAt - 60) * 1_000));
    expect(() => verifyGatewayToken(token)).toThrow("expired");
  });

  it("rejects malformed claims and excessive token lifetimes", () => {
    process.env.LLM_GATEWAY_TOKEN_SECRET = "test-only-gateway-signing-secret-with-32-bytes";
    expect(() => createGatewayToken({
      organizationId: "org_1",
      runId: "run_1",
      route: "codex-run",
      leaseTokenHash: "not-a-hash",
      maxOutputTokens: 100,
      expiresAt: Math.floor(Date.now() / 1_000) + 60,
    })).toThrow("claims");
    expect(() => createGatewayToken({
      organizationId: "org_1",
      runId: "run_1",
      route: "codex-run",
      leaseTokenHash: "a".repeat(64),
      maxOutputTokens: 100,
      expiresAt: Math.floor(Date.now() / 1_000) + 25 * 60 * 60,
    })).toThrow("lifetime");
  });
});

describe("same-origin mutation boundary", () => {
  it("requires an exact trusted Origin and rejects cross-site fetch metadata", () => {
    process.env.APP_URL = "https://omniagent.work";
    expect(() => assertTrustedOrigin(new Request("https://omniagent.work/api/runs", { method: "POST" })))
      .toThrowError(expect.objectContaining({ status: 403, code: "ORIGIN_REQUIRED" }));
    expect(() => assertTrustedOrigin(new Request("https://omniagent.work/api/runs", {
      method: "POST",
      headers: { origin: "https://omniagent.work" },
    }))).not.toThrow();
    expect(() => assertTrustedOrigin(new Request("https://omniagent.work/api/runs", {
      method: "POST",
      headers: { origin: "http://omniagent.work" },
    }))).toThrowError(expect.objectContaining({ status: 403, code: "INVALID_ORIGIN" }));
    expect(() => assertTrustedOrigin(new Request("https://omniagent.work/api/runs", {
      method: "POST",
      headers: { origin: "https://omniagent.work", "sec-fetch-site": "cross-site" },
    }))).toThrowError(expect.objectContaining({ status: 403, code: "INVALID_ORIGIN" }));
  });
});

describe("provider and workflow boundaries", () => {
  it("blocks loopback and private-network model endpoints", () => {
    for (const endpoint of [
      "https://localhost/v1",
      "https://127.0.0.1/v1",
      "https://10.2.3.4/v1",
      "https://172.16.4.5/v1",
      "https://192.168.1.2/v1",
      "https://[::1]/v1",
      "https://localhost./v1",
      "https://[::ffff:127.0.0.1]/v1",
    ]) {
      expect(() => validateProviderBaseUrl(endpoint), endpoint).toThrow("private network");
    }
    expect(validateProviderBaseUrl("https://models.example.com/v1/")).toBe("https://models.example.com/v1");
    expect(() => validateProviderBaseUrl("https://user:password@models.example.com/v1")).toThrow("credentials");
    expect(() => validateProviderBaseUrl("https://models.example.com/v1?api_key=secret")).toThrow("query");
  });

  it("requires a base URL for a custom provider", () => {
    const result = providerCreateSchema.safeParse({
      provider: "custom",
      label: "Private gateway",
      apiKey: "secret",
      defaultModel: "approved-model",
    });
    expect(result.success).toBe(false);
  });

  it("rejects cyclic workflow plans", () => {
    const result = createProjectSchema.safeParse({
      name: "Cyclic plan",
      objective: "This objective is long enough to be a valid project objective.",
      agents: [
        { id: "agent_1", name: "Planner", role: "Planner", goal: "Plan the work" },
      ],
      workflow: {
        name: "Invalid workflow",
        trigger: "manual",
        steps: [
          { id: "step_1", name: "One", agentId: "agent_1", needs: ["step_2"] },
          { id: "step_2", name: "Two", agentId: "agent_1", needs: ["step_1"] },
        ],
      },
    });
    expect(result.success).toBe(false);
    if (!result.success) expect(result.error.issues.some((issue) => issue.message.includes("acyclic"))).toBe(true);
  });
});
