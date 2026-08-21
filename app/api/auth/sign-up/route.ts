import { registerAccount } from "@/lib/auth/registration";
import { setSessionCookie } from "@/lib/auth/session";
import { apiError, assertTrustedOrigin, parseBody } from "@/lib/http";
import { signUpSchema } from "@/lib/validation/auth";

export async function POST(request: Request) {
  try {
    assertTrustedOrigin(request);
    const input = await parseBody(request, signUpSchema);
    const registration = await registerAccount(input, {
      ipAddress: request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null,
    });
    await setSessionCookie(registration.session);
    return Response.json(
      {
        user: registration.user,
        organizationId: registration.organizationId,
        invitationAccepted: registration.invitationAccepted,
      },
      { status: 201 },
    );
  } catch (error) {
    return apiError(error);
  }
}
