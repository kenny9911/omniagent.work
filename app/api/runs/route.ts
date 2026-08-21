import { requireSession } from "@/lib/auth/session";
import type { TenantContext } from "@/lib/db/repositories";
import { apiError, assertTrustedOrigin, parseBody } from "@/lib/http";
import { createRun, listRuns } from "@/lib/services/runs";
import { createRunSchema } from "@/lib/validation/run";

export const dynamic = "force-dynamic";

function context(request: Request, user: Awaited<ReturnType<typeof requireSession>>): TenantContext {
  return { organizationId: user.organizationId, actorId: user.id, role: user.role, ipAddress: request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null };
}

export async function GET(request: Request) {
  try {
    const user = await requireSession();
    return Response.json({ runs: listRuns(context(request, user)) });
  } catch (error) { return apiError(error); }
}

export async function POST(request: Request) {
  try {
    assertTrustedOrigin(request);
    const user = await requireSession();
    const input = await parseBody(request, createRunSchema);
    return Response.json({ run: createRun(context(request, user), input) }, { status: 201 });
  } catch (error) { return apiError(error); }
}
