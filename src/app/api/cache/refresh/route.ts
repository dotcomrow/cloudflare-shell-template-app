import { NextRequest } from "next/server";
import { handleRefreshRequest } from "./handler";

export async function POST(request: NextRequest) {
  return handleRefreshRequest(request);
}

export async function GET(request: NextRequest) {
  return handleRefreshRequest(request);
}
