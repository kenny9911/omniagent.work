import { getDatabaseHealth } from "@/lib/db/database";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const database = getDatabaseHealth();
    return Response.json({
      status: "healthy",
      service: "omniagent.work",
      database,
      runtime: process.env.AGENT_RUNTIME ?? "mock",
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    return Response.json(
      {
        status: "unhealthy",
        error: error instanceof Error ? error.message : "Unknown health check error",
      },
      { status: 503 },
    );
  }
}
