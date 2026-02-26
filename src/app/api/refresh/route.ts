import { NextRequest } from "next/server";
import { handleRefresh } from "../cache/refresh/route";

export async function POST(request: NextRequest) {
  return handleRefresh(request);
}

export async function GET(request: NextRequest) {
  return handleRefresh(request);
}
