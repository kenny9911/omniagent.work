import { requireSession } from "@/lib/auth/session";
import { createProject, listProjects, type TenantContext } from "@/lib/db/repositories";
import { apiError, assertTrustedOrigin, HttpError, parseBody } from "@/lib/http";
import { createProjectSchema } from "@/lib/validation/project";

export const dynamic = "force-dynamic";

function requestContext(request: Request, user: Awaited<ReturnType<typeof requireSession>>): TenantContext {
  return {
    organizationId: user.organizationId,
    actorId: user.id,
    role: user.role,
    ipAddress: request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null,
  };
}

function requireProjectEditor(role: string) {
  if (role === "viewer") {
    throw new HttpError(403, "Your role cannot create or edit projects", "INSUFFICIENT_ROLE");
  }
}

export async function GET(request: Request) {
  try {
    const user = await requireSession();
    return Response.json({ projects: listProjects(requestContext(request, user)) });
  } catch (error) {
    return apiError(error);
  }
}

export async function POST(request: Request) {
  try {
    assertTrustedOrigin(request);
    const user = await requireSession();
    requireProjectEditor(user.role);
    const input = await parseBody(request, createProjectSchema);
    const project = createProject(requestContext(request, user), input);
    return Response.json({ project }, { status: 201 });
  } catch (error) {
    return apiError(error);
  }
}
