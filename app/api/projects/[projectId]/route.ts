import { requireSession } from "@/lib/auth/session";
import { deleteProject, getProject, updateProject, type TenantContext } from "@/lib/db/repositories";
import { apiError, assertTrustedOrigin, HttpError, parseBody } from "@/lib/http";
import { projectIdentifierSchema, updateProjectSchema } from "@/lib/validation/project";

export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{ projectId: string }>;
}

function requestContext(request: Request, user: Awaited<ReturnType<typeof requireSession>>): TenantContext {
  return {
    organizationId: user.organizationId,
    actorId: user.id,
    role: user.role,
    ipAddress: request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null,
  };
}

async function projectIdFrom(context: RouteContext) {
  return projectIdentifierSchema.parse((await context.params).projectId);
}

function requireProjectEditor(role: string) {
  if (role === "viewer") {
    throw new HttpError(403, "Your role cannot edit projects", "INSUFFICIENT_ROLE");
  }
}

function requireProjectDeleter(role: string) {
  if (role !== "owner" && role !== "admin") {
    throw new HttpError(403, "Only organization owners and admins can delete projects", "INSUFFICIENT_ROLE");
  }
}

export async function GET(request: Request, routeContext: RouteContext) {
  try {
    const user = await requireSession();
    const project = getProject(requestContext(request, user), await projectIdFrom(routeContext));
    if (!project) throw new HttpError(404, "Project not found", "PROJECT_NOT_FOUND");
    return Response.json({ project });
  } catch (error) {
    return apiError(error);
  }
}

export async function PATCH(request: Request, routeContext: RouteContext) {
  try {
    assertTrustedOrigin(request);
    const user = await requireSession();
    requireProjectEditor(user.role);
    const input = await parseBody(request, updateProjectSchema);
    const project = updateProject(requestContext(request, user), await projectIdFrom(routeContext), input);
    if (!project) throw new HttpError(404, "Project not found", "PROJECT_NOT_FOUND");
    return Response.json({ project });
  } catch (error) {
    return apiError(error);
  }
}

export async function DELETE(request: Request, routeContext: RouteContext) {
  try {
    assertTrustedOrigin(request);
    const user = await requireSession();
    requireProjectDeleter(user.role);
    const deleted = deleteProject(requestContext(request, user), await projectIdFrom(routeContext));
    if (!deleted) throw new HttpError(404, "Project not found", "PROJECT_NOT_FOUND");
    return new Response(null, { status: 204 });
  } catch (error) {
    return apiError(error);
  }
}
