import { requireSession } from "@/lib/auth/session";
import { buildInvitationUrl } from "@/lib/auth/invitations";
import {
  deleteMember,
  inviteMember,
  listMembers,
  listPendingInvitations,
  updateMember,
  type TenantContext,
} from "@/lib/db/repositories";
import { apiError, assertTrustedOrigin, HttpError, parseBody } from "@/lib/http";
import { resolveLocale } from "@/lib/i18n/config";
import {
  memberInviteSchema,
  memberUpdateSchema,
  projectIdentifierSchema,
} from "@/lib/validation/project";

export const dynamic = "force-dynamic";

function requestContext(request: Request, user: Awaited<ReturnType<typeof requireSession>>): TenantContext {
  return {
    organizationId: user.organizationId,
    actorId: user.id,
    role: user.role,
    ipAddress: request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null,
  };
}

function requireTeamManager(role: string) {
  if (role !== "owner" && role !== "admin") {
    throw new HttpError(403, "Only organization owners and admins can manage members", "INSUFFICIENT_ROLE");
  }
}

export async function GET(request: Request) {
  try {
    const user = await requireSession();
    const context = requestContext(request, user);
    return Response.json({
      members: listMembers(context),
      invitations: user.role === "owner" || user.role === "admin" ? listPendingInvitations(context) : [],
    });
  } catch (error) {
    return apiError(error);
  }
}

export async function POST(request: Request) {
  try {
    assertTrustedOrigin(request);
    const user = await requireSession();
    requireTeamManager(user.role);
    const input = await parseBody(request, memberInviteSchema);
    const result = inviteMember(requestContext(request, user), input);
    if (result.kind === "invitation") {
      return Response.json(
        {
          result: {
            kind: result.kind,
            invitation: result.invitation,
            invitationUrl: buildInvitationUrl(
              request.url,
              resolveLocale(input.locale ?? user.locale),
              result.invitationToken,
            ),
          },
        },
        { status: 201 },
      );
    }
    return Response.json({ result }, { status: 201 });
  } catch (error) {
    return apiError(error);
  }
}

export async function PATCH(request: Request) {
  try {
    assertTrustedOrigin(request);
    const user = await requireSession();
    requireTeamManager(user.role);
    const input = await parseBody(request, memberUpdateSchema);
    const member = updateMember(requestContext(request, user), input);
    if (!member) throw new HttpError(404, "Member not found", "MEMBER_NOT_FOUND");
    return Response.json({ member });
  } catch (error) {
    return apiError(error);
  }
}

export async function DELETE(request: Request) {
  try {
    assertTrustedOrigin(request);
    const user = await requireSession();
    requireTeamManager(user.role);
    const requestedId = new URL(request.url).searchParams.get("userId");
    if (!requestedId) throw new HttpError(400, "Member userId is required", "MEMBER_ID_REQUIRED");
    const userId = projectIdentifierSchema.parse(requestedId);
    if (!deleteMember(requestContext(request, user), userId)) {
      throw new HttpError(404, "Member not found", "MEMBER_NOT_FOUND");
    }
    return new Response(null, { status: 204 });
  } catch (error) {
    return apiError(error);
  }
}
