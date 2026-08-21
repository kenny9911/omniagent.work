import { ZodError, type ZodType } from "zod";

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
    public code = "REQUEST_ERROR",
  ) {
    super(message);
  }
}

export async function parseBody<T>(request: Request, schema: ZodType<T>) {
  let payload: unknown;
  try {
    payload = await request.json();
  } catch {
    throw new HttpError(400, "Request body must be valid JSON", "INVALID_JSON");
  }
  return schema.parse(payload);
}

export function assertTrustedOrigin(request: Request) {
  if (request.headers.get("sec-fetch-site") === "cross-site") {
    throw new HttpError(403, "Request origin is not allowed", "INVALID_ORIGIN");
  }

  const origin = request.headers.get("origin");
  if (!origin) {
    throw new HttpError(403, "Request origin is required", "ORIGIN_REQUIRED");
  }

  let actualOrigin: string;
  let expectedOrigin: string;
  try {
    actualOrigin = new URL(origin).origin;
    expectedOrigin = new URL(process.env.APP_URL?.trim() || request.url).origin;
  } catch {
    throw new HttpError(403, "Request origin is not allowed", "INVALID_ORIGIN");
  }

  if (actualOrigin !== expectedOrigin) {
    throw new HttpError(403, "Request origin is not allowed", "INVALID_ORIGIN");
  }
}

export function apiError(error: unknown) {
  if (error instanceof HttpError) {
    return Response.json({ error: error.message, code: error.code }, { status: error.status });
  }
  if (error instanceof ZodError) {
    return Response.json(
      { error: "Request validation failed", code: "VALIDATION_ERROR", issues: error.issues },
      { status: 422 },
    );
  }
  if (error instanceof Error && error.message === "UNAUTHORIZED") {
    return Response.json({ error: "Authentication required", code: "UNAUTHORIZED" }, { status: 401 });
  }
  console.error("Unhandled API error", error);
  return Response.json({ error: "An unexpected error occurred", code: "INTERNAL_ERROR" }, { status: 500 });
}
