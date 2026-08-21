import { requireSession } from "@/lib/auth/session";
import { apiError, assertTrustedOrigin } from "@/lib/http";
import { generateBlueprint } from "@/lib/services/blueprint";

export const maxDuration = 90;

export async function POST(request: Request) {
  try {
    assertTrustedOrigin(request);
    const user = await requireSession({ allowDemo: true });
    const payload = await request.json();
    const blueprint = await generateBlueprint(user.organizationId, payload);
    return Response.json({ blueprint });
  } catch (error) {
    return apiError(error);
  }
}
