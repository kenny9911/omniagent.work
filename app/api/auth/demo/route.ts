import { createSession, isDemoModeEnabled } from "@/lib/auth/session";
import { seedDemoData } from "@/lib/db/seed";
import { apiError, assertTrustedOrigin, HttpError } from "@/lib/http";

export async function POST(request: Request) {
  try {
    assertTrustedOrigin(request);
    if (!isDemoModeEnabled()) {
      throw new HttpError(404, "Demo mode is disabled", "DEMO_DISABLED");
    }
    const ids = await seedDemoData();
    await createSession(ids.user, ids.organization);
    return Response.json({ ok: true });
  } catch (error) {
    return apiError(error);
  }
}
