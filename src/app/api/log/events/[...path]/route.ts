import { NextRequest } from "next/server";
import { handleLogProxyRequest } from "../handler";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  return handleLogProxyRequest(request);
}
