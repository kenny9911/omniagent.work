import { getDatabase } from "@/lib/db/database";
import { assertActiveGatewayRun } from "@/lib/llm/gateway-authorization";
import { getProviderConnection } from "@/lib/llm/gateway";
import { pinnedProviderRequest, validateProviderBaseUrl } from "@/lib/llm/pinned-http";
import { verifyGatewayToken } from "@/lib/llm/service-token";

export const dynamic = "force-dynamic";
export const maxDuration = 300;
export const runtime = "nodejs";

function bearerToken(request: Request) {
  const authorization = request.headers.get("authorization");
  if (!authorization?.startsWith("Bearer ")) throw new Error("Missing gateway bearer token");
  return authorization.slice(7);
}

export async function POST(request: Request) {
  try {
    const claims = verifyGatewayToken(bearerToken(request));
    const database = getDatabase();
    assertActiveGatewayRun(database, claims);
    const connection = getProviderConnection(claims.organizationId);
    if (!connection) return Response.json({ error: { message: "No enabled provider route is configured", type: "gateway_configuration_error" } }, { status: 503 });
    if (connection.provider !== "openai" && connection.provider !== "custom") {
      return Response.json({ error: { message: "This provider is available for planning but is not certified for the Codex Responses protocol", type: "provider_incompatible" } }, { status: 422 });
    }

    const incoming = await request.json() as Record<string, unknown>;
    const requestedMax = typeof incoming.max_output_tokens === "number" && Number.isFinite(incoming.max_output_tokens)
      ? Math.floor(incoming.max_output_tokens)
      : claims.maxOutputTokens;
    const payload = {
      ...incoming,
      model: connection.defaultModel,
      max_output_tokens: Math.min(Math.max(1, requestedMax), claims.maxOutputTokens),
    };
    const baseUrl = validateProviderBaseUrl(connection.baseUrl ?? "https://api.openai.com/v1");
    const upstream = await pinnedProviderRequest(`${baseUrl}/responses`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${connection.apiKey}` },
      body: JSON.stringify(payload),
      signal: request.signal,
    });

    database.prepare(
      `INSERT INTO audit_logs (id, organization_id, actor_id, action, target_type, target_id, metadata_json, created_at)
       VALUES (?, ?, NULL, 'llm.response.requested', 'run', ?, ?, ?)`,
    ).run(crypto.randomUUID(), claims.organizationId, claims.runId, JSON.stringify({ provider: connection.provider, model: connection.defaultModel, route: claims.route, status: upstream.status }), new Date().toISOString());

    const headers = new Headers();
    headers.set("content-type", upstream.headers.get("content-type") ?? "application/json");
    headers.set("cache-control", "no-store");
    if (upstream.headers.get("openai-request-id")) headers.set("openai-request-id", upstream.headers.get("openai-request-id")!);
    return new Response(upstream.body, { status: upstream.status, headers });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Gateway request failed";
    const status = message.includes("token") || message.includes("bearer") ? 401 : 400;
    return Response.json({ error: { message, type: "gateway_error" } }, { status });
  }
}
