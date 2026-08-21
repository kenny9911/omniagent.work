import { destroySession } from "@/lib/auth/session";
import { apiError, assertTrustedOrigin } from "@/lib/http";

export async function POST(request: Request) {
  try {
    assertTrustedOrigin(request);
    await destroySession();
    return Response.json({ ok: true });
  } catch (error) {
    return apiError(error);
  }
}
