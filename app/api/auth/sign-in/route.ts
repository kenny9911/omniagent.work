import { getDatabase } from "@/lib/db/database";
import { createSession } from "@/lib/auth/session";
import { apiError, assertTrustedOrigin, HttpError, parseBody } from "@/lib/http";
import { verifyPassword } from "@/lib/security/crypto";
import { signInSchema } from "@/lib/validation/auth";

interface SignInRow {
  id: string;
  email: string;
  name: string;
  password_hash: string;
  organization_id: string;
}

export async function POST(request: Request) {
  try {
    assertTrustedOrigin(request);
    const input = await parseBody(request, signInSchema);
    const row = getDatabase()
      .prepare(
        `SELECT u.id, u.email, u.name, u.password_hash, m.organization_id
         FROM users u JOIN memberships m ON m.user_id = u.id
         WHERE u.email = ? AND m.status = 'active'
         ORDER BY m.created_at ASC LIMIT 1`,
      )
      .get(input.email) as SignInRow | undefined;

    if (!row || !(await verifyPassword(input.password, row.password_hash))) {
      throw new HttpError(401, "Email or password is incorrect", "INVALID_CREDENTIALS");
    }

    await createSession(row.id, row.organization_id);
    return Response.json({ user: { id: row.id, email: row.email, name: row.name } });
  } catch (error) {
    return apiError(error);
  }
}
