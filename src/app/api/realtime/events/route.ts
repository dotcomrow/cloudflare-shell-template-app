import type { NextRequest } from "next/server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const ALLOWED_CHANNELS = new Set(["internal.realtime.probe"]);
const HEARTBEAT_MS = 5_000;

function jsonResponse(body: Record<string, unknown>, status: number): Response {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "no-store, no-cache, must-revalidate" },
  });
}

export async function GET(request: NextRequest): Promise<Response> {
  const channel = request.nextUrl.searchParams.get("channel")?.trim() || "";
  if (!ALLOWED_CHANNELS.has(channel)) {
    return jsonResponse({ ok: false, error: "Unknown realtime channel." }, 404);
  }

  const encoder = new TextEncoder();
  let heartbeat: ReturnType<typeof setInterval> | null = null;
  let sequence = 0;
  let closed = false;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (kind: "ready" | "heartbeat") => {
        if (closed) return;
        sequence += 1;
        const payload = JSON.stringify({
          kind,
          channel,
          sequence,
          serverTime: new Date().toISOString(),
        });
        controller.enqueue(encoder.encode(`id: ${sequence}\ndata: ${payload}\n\n`));
      };
      const close = () => {
        if (closed) return;
        closed = true;
        if (heartbeat) clearInterval(heartbeat);
        heartbeat = null;
        try {
          controller.close();
        } catch {
          // The client may already have disconnected.
        }
      };
      request.signal.addEventListener("abort", close, { once: true });
      send("ready");
      heartbeat = setInterval(() => send("heartbeat"), HEARTBEAT_MS);
    },
    cancel() {
      closed = true;
      if (heartbeat) clearInterval(heartbeat);
      heartbeat = null;
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-store, no-cache, must-revalidate, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
