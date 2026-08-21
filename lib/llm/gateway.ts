import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { getDatabase } from "@/lib/db/database";
import { decryptSecret } from "@/lib/security/crypto";
import type { GenerateRequest, GenerateResult, ProviderConnection } from "@/lib/llm/types";
import type { ProviderKind } from "@/lib/domain";

interface ProviderRow {
  id: string;
  organization_id: string;
  provider: ProviderKind;
  label: string;
  base_url: string | null;
  api_key_encrypted: string | null;
  default_model: string;
}

function trimSlash(value: string) {
  return value.replace(/\/+$/, "");
}

function isPrivateNetworkHost(value: string) {
  const host = value.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local")) return true;
  const addressKind = isIP(host);
  if (addressKind === 4) {
    const [first, second] = host.split(".").map(Number);
    return first === 0
      || first === 10
      || first === 127
      || (first === 100 && second >= 64 && second <= 127)
      || (first === 169 && second === 254)
      || (first === 172 && second >= 16 && second <= 31)
      || (first === 192 && (second === 0 || second === 168))
      || (first === 198 && (second === 18 || second === 19))
      || first >= 224;
  }
  if (addressKind === 6) {
    return host === "::"
      || host === "::1"
      || host.startsWith("::ffff:")
      || /^f[cd][0-9a-f]{2}:/.test(host)
      || /^fe[89ab][0-9a-f]:/.test(host)
      || /^ff[0-9a-f]{2}:/.test(host);
  }
  return false;
}

export function validateProviderBaseUrl(value: string) {
  const url = new URL(value);
  if (url.protocol !== "https:" && !(process.env.NODE_ENV !== "production" && url.protocol === "http:")) {
    throw new Error("Provider URL must use HTTPS");
  }
  if (url.username || url.password) throw new Error("Provider URL cannot contain credentials");
  if (url.search || url.hash) throw new Error("Provider URL cannot contain a query or fragment");
  if (isPrivateNetworkHost(url.hostname)) throw new Error("Provider URL cannot target a private network");
  return trimSlash(url.toString());
}

export async function validateProviderNetworkTarget(value: string) {
  const baseUrl = validateProviderBaseUrl(value);
  const url = new URL(baseUrl);
  if (!isIP(url.hostname.replace(/^\[|\]$/g, ""))) {
    const addresses = await lookup(url.hostname, { all: true, verbatim: true });
    if (!addresses.length || addresses.some(({ address }) => isPrivateNetworkHost(address))) {
      throw new Error("Provider URL cannot resolve to a private network");
    }
  }
  return baseUrl;
}

export function getProviderConnection(organizationId: string): ProviderConnection | null {
  const row = getDatabase()
    .prepare(
      `SELECT id, organization_id, provider, label, base_url, api_key_encrypted, default_model
       FROM provider_configs
       WHERE organization_id = ? AND enabled = 1
       ORDER BY is_default DESC, created_at ASC LIMIT 1`,
    )
    .get(organizationId) as ProviderRow | undefined;

  if (!row) {
    const apiKey = process.env.OPENAI_API_KEY;
    if (!apiKey) return null;
    return {
      id: "environment-openai",
      organizationId,
      provider: "openai",
      label: "OpenAI (environment)",
      baseUrl: "https://api.openai.com/v1",
      apiKey,
      defaultModel: process.env.OPENAI_DEFAULT_MODEL ?? "gpt-5.6-terra",
    };
  }

  if (!row.api_key_encrypted || (row.provider === "custom" && !row.base_url)) return null;

  return {
    id: row.id,
    organizationId: row.organization_id,
    provider: row.provider,
    label: row.label,
    baseUrl: row.base_url,
    apiKey: decryptSecret(row.api_key_encrypted),
    defaultModel: row.default_model,
  };
}

async function checkedJson(response: Response) {
  const text = await response.text();
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    body = { raw: text.slice(0, 500) };
  }
  if (!response.ok) {
    const message = typeof body === "object" && body && "error" in body
      ? JSON.stringify((body as { error: unknown }).error)
      : `Provider request failed (${response.status})`;
    throw new Error(message);
  }
  return body as Record<string, unknown>;
}

async function openAIResponse(connection: ProviderConnection, request: GenerateRequest): Promise<GenerateResult> {
  const baseUrl = await validateProviderNetworkTarget(connection.baseUrl ?? "https://api.openai.com/v1");
  const response = await fetch(`${baseUrl}/responses`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${connection.apiKey}` },
    body: JSON.stringify({
      model: connection.defaultModel,
      instructions: request.system,
      input: request.prompt,
      max_output_tokens: request.maxOutputTokens ?? 3000,
      temperature: request.temperature ?? 0.2,
    }),
    signal: AbortSignal.timeout(60_000),
    redirect: "error",
  });
  const body = await checkedJson(response);
  const output = Array.isArray(body.output) ? body.output as Array<Record<string, unknown>> : [];
  const text = typeof body.output_text === "string"
    ? body.output_text
    : output.flatMap((item) => Array.isArray(item.content) ? item.content as Array<Record<string, unknown>> : [])
      .map((part) => typeof part.text === "string" ? part.text : "")
      .join("");
  const usage = body.usage as Record<string, number> | undefined;
  return {
    text,
    provider: connection.provider,
    model: connection.defaultModel,
    usage: usage ? { inputTokens: usage.input_tokens, outputTokens: usage.output_tokens } : undefined,
  };
}

async function anthropicResponse(connection: ProviderConnection, request: GenerateRequest): Promise<GenerateResult> {
  const baseUrl = await validateProviderNetworkTarget(connection.baseUrl ?? "https://api.anthropic.com/v1");
  const response = await fetch(`${baseUrl}/messages`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-api-key": connection.apiKey,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model: connection.defaultModel,
      system: request.system,
      messages: [{ role: "user", content: request.prompt }],
      max_tokens: request.maxOutputTokens ?? 3000,
      temperature: request.temperature ?? 0.2,
    }),
    signal: AbortSignal.timeout(60_000),
    redirect: "error",
  });
  const body = await checkedJson(response);
  const content = Array.isArray(body.content) ? body.content as Array<Record<string, unknown>> : [];
  const usage = body.usage as Record<string, number> | undefined;
  return {
    text: content.map((part) => typeof part.text === "string" ? part.text : "").join(""),
    provider: "anthropic",
    model: connection.defaultModel,
    usage: usage ? { inputTokens: usage.input_tokens, outputTokens: usage.output_tokens } : undefined,
  };
}

async function googleResponse(connection: ProviderConnection, request: GenerateRequest): Promise<GenerateResult> {
  const baseUrl = await validateProviderNetworkTarget(connection.baseUrl ?? "https://generativelanguage.googleapis.com/v1beta");
  const response = await fetch(`${baseUrl}/models/${encodeURIComponent(connection.defaultModel)}:generateContent?key=${encodeURIComponent(connection.apiKey)}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: request.system }] },
      contents: [{ role: "user", parts: [{ text: request.prompt }] }],
      generationConfig: {
        temperature: request.temperature ?? 0.2,
        maxOutputTokens: request.maxOutputTokens ?? 3000,
        responseMimeType: "application/json",
      },
    }),
    signal: AbortSignal.timeout(60_000),
    redirect: "error",
  });
  const body = await checkedJson(response);
  const candidates = Array.isArray(body.candidates) ? body.candidates as Array<Record<string, unknown>> : [];
  const content = candidates[0]?.content as Record<string, unknown> | undefined;
  const parts = Array.isArray(content?.parts) ? content.parts as Array<Record<string, unknown>> : [];
  const usage = body.usageMetadata as Record<string, number> | undefined;
  return {
    text: parts.map((part) => typeof part.text === "string" ? part.text : "").join(""),
    provider: "google",
    model: connection.defaultModel,
    usage: usage ? { inputTokens: usage.promptTokenCount, outputTokens: usage.candidatesTokenCount } : undefined,
  };
}

async function chatCompatibleResponse(connection: ProviderConnection, request: GenerateRequest): Promise<GenerateResult> {
  const baseUrl = await validateProviderNetworkTarget(connection.baseUrl ?? "https://openrouter.ai/api/v1");
  const response = await fetch(`${baseUrl}/chat/completions`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${connection.apiKey}` },
    body: JSON.stringify({
      model: connection.defaultModel,
      messages: [
        { role: "system", content: request.system },
        { role: "user", content: request.prompt },
      ],
      max_tokens: request.maxOutputTokens ?? 3000,
      temperature: request.temperature ?? 0.2,
      response_format: { type: "json_object" },
    }),
    signal: AbortSignal.timeout(60_000),
    redirect: "error",
  });
  const body = await checkedJson(response);
  const choices = Array.isArray(body.choices) ? body.choices as Array<Record<string, unknown>> : [];
  const message = choices[0]?.message as Record<string, unknown> | undefined;
  const usage = body.usage as Record<string, number> | undefined;
  return {
    text: typeof message?.content === "string" ? message.content : "",
    provider: connection.provider,
    model: connection.defaultModel,
    usage: usage ? { inputTokens: usage.prompt_tokens, outputTokens: usage.completion_tokens } : undefined,
  };
}

export async function generateWithGateway(organizationId: string, request: GenerateRequest): Promise<GenerateResult | null> {
  const connection = getProviderConnection(organizationId);
  if (!connection) return null;

  if (connection.provider === "anthropic") return anthropicResponse(connection, request);
  if (connection.provider === "google") return googleResponse(connection, request);
  if (connection.provider === "openrouter") return chatCompatibleResponse(connection, request);
  return openAIResponse(connection, request);
}

export function extractJson(value: string) {
  const fenced = value.match(/```(?:json)?\s*([\s\S]*?)```/i)?.[1];
  const source = fenced ?? value;
  const start = source.indexOf("{");
  const end = source.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("Model response did not contain a JSON object");
  return JSON.parse(source.slice(start, end + 1)) as unknown;
}
