import { handlePublicCmsFunctionRequest } from "@lib/cms/public-cms-functions";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type RouteContext = {
  params: Promise<{ functionName: string }>;
};

export async function GET(request: Request, context: RouteContext): Promise<Response> {
  const { functionName } = await context.params;
  return handlePublicCmsFunctionRequest(request, functionName);
}
