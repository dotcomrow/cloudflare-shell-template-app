import { jsonResponse } from "../../../platform-action";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(): Promise<Response> {
  return jsonResponse(
    {
      ok: false,
      error: "Browser subscription lifecycle updates are no longer supported. Use Subscribe or Unsubscribe.",
    },
    { status: 410 },
  );
}
