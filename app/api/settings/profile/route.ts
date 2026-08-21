import { requireSession } from "@/lib/auth/session";
import { getProfile, updateProfile, type TenantContext } from "@/lib/db/repositories";
import { apiError, assertTrustedOrigin, HttpError, parseBody } from "@/lib/http";
import { profileUpdateSchema } from "@/lib/validation/project";

export const dynamic = "force-dynamic";

function requestContext(request: Request, user: Awaited<ReturnType<typeof requireSession>>): TenantContext {
  return {
    organizationId: user.organizationId,
    actorId: user.id,
    role: user.role,
    ipAddress: request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null,
  };
}

export async function GET(request: Request) {
  try {
    const user = await requireSession();
    const profile = getProfile(requestContext(request, user));
    if (!profile) throw new HttpError(404, "Profile not found", "PROFILE_NOT_FOUND");
    return Response.json({ profile });
  } catch (error) {
    return apiError(error);
  }
}

export async function PATCH(request: Request) {
  try {
    assertTrustedOrigin(request);
    const user = await requireSession();
    const input = await parseBody(request, profileUpdateSchema);
    const profile = updateProfile(requestContext(request, user), input);
    if (!profile) throw new HttpError(404, "Profile not found", "PROFILE_NOT_FOUND");
    return Response.json({ profile });
  } catch (error) {
    return apiError(error);
  }
}
