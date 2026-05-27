import { NextRequest } from "next/server";
import { handleLogEventsRequest } from "./handler";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  return handleLogEventsRequest(request);
}
