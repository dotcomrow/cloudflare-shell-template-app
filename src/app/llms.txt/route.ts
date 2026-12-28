import { serveLlmsTxt } from "@lib/cms/llms-txt";

export const dynamic = "force-dynamic";

export function GET(request: Request): Promise<Response> {
  return serveLlmsTxt(request);
}
