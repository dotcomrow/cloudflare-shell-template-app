import { NextRequest } from "next/server";
import { handleRefreshRequest } from "../cache/refresh/handler";

export async function POST(request: NextRequest) {
  return handleRefreshRequest(request);
}

export async function GET(request: NextRequest) {
  return handleRefreshRequest(request);
}
