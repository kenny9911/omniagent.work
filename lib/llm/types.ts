import type { ProviderKind } from "@/lib/domain";

export interface ProviderConnection {
  id: string;
  organizationId: string;
  provider: ProviderKind;
  label: string;
  baseUrl: string | null;
  apiKey: string;
  defaultModel: string;
}

export interface GenerateRequest {
  system: string;
  prompt: string;
  temperature?: number;
  maxOutputTokens?: number;
}

export interface GenerateResult {
  text: string;
  provider: ProviderKind | "mock";
  model: string;
  usage?: {
    inputTokens?: number;
    outputTokens?: number;
  };
}

export interface GatewayTokenClaims {
  version: 1;
  organizationId: string;
  runId: string;
  route: "codex-run";
  leaseTokenHash: string;
  maxOutputTokens: number;
  issuedAt: number;
  expiresAt: number;
}
