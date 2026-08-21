import { requireSession } from "@/lib/auth/session";
import {
  createProviderConfig,
  deleteProviderConfig,
  getProviderConfig,
  listProviderConfigs,
  updateProviderConfig,
  type TenantContext,
} from "@/lib/db/repositories";
import { apiError, assertTrustedOrigin, HttpError, parseBody } from "@/lib/http";
import { validateProviderBaseUrl } from "@/lib/llm/gateway";
import { projectIdentifierSchema, providerCreateSchema, providerUpdateSchema } from "@/lib/validation/project";

export const dynamic = "force-dynamic";

function requestContext(request: Request, user: Awaited<ReturnType<typeof requireSession>>): TenantContext {
  return {
    organizationId: user.organizationId,
    actorId: user.id,
    role: user.role,
    ipAddress: request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null,
  };
}

function requireProviderManager(role: string) {
  if (role !== "owner" && role !== "admin") {
    throw new HttpError(403, "Only organization owners and admins can manage model providers", "INSUFFICIENT_ROLE");
  }
}

function normalizeBaseUrl<T extends { baseUrl?: string | null }>(input: T): T {
  if (!input.baseUrl) return input;
  try {
    return { ...input, baseUrl: validateProviderBaseUrl(input.baseUrl) };
  } catch (error) {
    throw new HttpError(422, error instanceof Error ? error.message : "Provider URL is not allowed", "INVALID_PROVIDER_URL");
  }
}

export async function GET(request: Request) {
  try {
    const user = await requireSession();
    requireProviderManager(user.role);
    const context = requestContext(request, user);
    const requestedId = new URL(request.url).searchParams.get("id");
    if (requestedId) {
      const provider = getProviderConfig(context, projectIdentifierSchema.parse(requestedId));
      if (!provider) throw new HttpError(404, "Provider configuration not found", "PROVIDER_NOT_FOUND");
      return Response.json({ provider });
    }
    return Response.json({ providers: listProviderConfigs(context) });
  } catch (error) {
    return apiError(error);
  }
}

export async function POST(request: Request) {
  try {
    assertTrustedOrigin(request);
    const user = await requireSession();
    requireProviderManager(user.role);
    const input = normalizeBaseUrl(await parseBody(request, providerCreateSchema));
    const provider = createProviderConfig(requestContext(request, user), input);
    return Response.json({ provider }, { status: 201 });
  } catch (error) {
    return apiError(error);
  }
}

export async function PATCH(request: Request) {
  try {
    assertTrustedOrigin(request);
    const user = await requireSession();
    requireProviderManager(user.role);
    const input = normalizeBaseUrl(await parseBody(request, providerUpdateSchema));
    const provider = updateProviderConfig(requestContext(request, user), input);
    if (!provider) throw new HttpError(404, "Provider configuration not found", "PROVIDER_NOT_FOUND");
    return Response.json({ provider });
  } catch (error) {
    return apiError(error);
  }
}

export async function DELETE(request: Request) {
  try {
    assertTrustedOrigin(request);
    const user = await requireSession();
    requireProviderManager(user.role);
    const requestedId = new URL(request.url).searchParams.get("id");
    if (!requestedId) throw new HttpError(400, "Provider id is required", "PROVIDER_ID_REQUIRED");
    const providerId = projectIdentifierSchema.parse(requestedId);
    if (!deleteProviderConfig(requestContext(request, user), providerId)) {
      throw new HttpError(404, "Provider configuration not found", "PROVIDER_NOT_FOUND");
    }
    return new Response(null, { status: 204 });
  } catch (error) {
    return apiError(error);
  }
}
