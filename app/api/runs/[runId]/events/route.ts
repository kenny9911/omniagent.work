import { requireSession } from "@/lib/auth/session";
import type { TenantContext } from "@/lib/db/repositories";
import { apiError } from "@/lib/http";
import { getRunEvents } from "@/lib/services/runs";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(request: Request, { params }: { params: Promise<{ runId: string }> }) {
  try {
    const [user, { runId }] = await Promise.all([requireSession(), params]);
    const context: TenantContext = { organizationId: user.organizationId, actorId: user.id, role: user.role };
    const initialCursor = Number.parseInt(request.headers.get("last-event-id") ?? new URL(request.url).searchParams.get("after") ?? "0", 10) || 0;
    getRunEvents(context, runId, initialCursor);
    const encoder = new TextEncoder();
    let cursor = initialCursor;
    let ticks = 0;
    let lastStatus = "";
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(encoder.encode("retry: 1000\n\n"));
        const push = () => {
          try {
            const snapshot = getRunEvents(context, runId, cursor);
            for (const event of snapshot.events) {
              cursor = event.sequence;
              controller.enqueue(encoder.encode(`id: ${event.sequence}\nevent: run.event\ndata: ${JSON.stringify(event)}\n\n`));
            }
            if (snapshot.status !== lastStatus) {
              lastStatus = snapshot.status;
              controller.enqueue(encoder.encode(`event: run.status\ndata: ${JSON.stringify({ status: snapshot.status })}\n\n`));
            }
            ticks += 1;
            if (["waiting_approval", "completed", "failed", "cancelled"].includes(snapshot.status) || ticks >= 50) {
              if (timer) clearInterval(timer);
              controller.close();
            } else if (ticks % 10 === 0) {
              controller.enqueue(encoder.encode(": keepalive\n\n"));
            }
          } catch (error) {
            if (timer) clearInterval(timer);
            controller.error(error);
          }
        };
        const timer = setInterval(push, 800);
        push();
        request.signal.addEventListener("abort", () => { clearInterval(timer); try { controller.close(); } catch { /* already closed */ } });
      },
    });
    return new Response(stream, { headers: { "content-type": "text/event-stream", "cache-control": "no-cache, no-transform", connection: "keep-alive", "x-accel-buffering": "no" } });
  } catch (error) { return apiError(error); }
}
