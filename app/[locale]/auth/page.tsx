import { notFound, redirect } from "next/navigation";
import { findActiveInvitation } from "@/lib/auth/invitations";
import { AuthPanel } from "@/components/workspace/auth-panel";
import { getSessionUser } from "@/lib/auth/session";
import { isLocale } from "@/lib/i18n/config";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { invitationTokenSchema } from "@/lib/validation/auth";

export default async function AuthPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ invite?: string | string[] }>;
}) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const user = await getSessionUser({ allowDemo: false });
  if (user) redirect(`/${locale}/app`);

  const inviteValue = (await searchParams).invite;
  const parsedToken = invitationTokenSchema.safeParse(
    typeof inviteValue === "string" ? inviteValue : undefined,
  );
  const invitation = parsedToken.success ? findActiveInvitation(parsedToken.data) : null;

  return (
    <AuthPanel
      locale={locale}
      dictionary={getDictionary(locale)}
      invitation={invitation && parsedToken.success ? {
        token: parsedToken.data,
        email: invitation.email,
        organizationName: invitation.organizationName,
        role: invitation.role,
      } : undefined}
      invalidInvitation={inviteValue !== undefined && !invitation}
    />
  );
}
