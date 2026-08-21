import { requireSession } from "@/lib/auth/session";
import type { TenantContext } from "@/lib/db/repositories";
import { apiError, assertTrustedOrigin, parseBody } from "@/lib/http";
import { decideApproval } from "@/lib/services/runs";
import { approvalDecisionSchema } from "@/lib/validation/run";

export async function POST(request: Request, { params }: { params: Promise<{ approvalId: string }> }) {
  try {
    assertTrustedOrigin(request);
    const [user, { approvalId }, input] = await Promise.all([requireSession(), params, parseBody(request, approvalDecisionSchema)]);
    const context: TenantContext = { organizationId: user.organizationId, actorId: user.id, role: user.role, ipAddress: request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null };
    return Response.json({ run: decideApproval(context, approvalId, input) });
  } catch (error) { return apiError(error); }
}
