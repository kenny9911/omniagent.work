import { requireSession } from "@/lib/auth/session";
import type { TenantContext } from "@/lib/db/repositories";
import { apiError } from "@/lib/http";
import { getRun } from "@/lib/services/runs";

export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: Promise<{ runId: string }> }) {
  try {
    const [user, { runId }] = await Promise.all([requireSession(), params]);
    const context: TenantContext = { organizationId: user.organizationId, actorId: user.id, role: user.role, ipAddress: request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null };
    return Response.json({ run: getRun(context, runId) });
  } catch (error) { return apiError(error); }
}
