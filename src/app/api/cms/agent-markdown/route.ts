import { readPublicPageMarkdown } from "@lib/cms/public-page-markdown";
import { AGENT_MARKDOWN_ROUTE, wantsAgentMarkdown } from "@lib/cms/agent-markdown-negotiation";

export const dynamic = "force-dynamic";

const headers = {
  "cache-control": "no-store",
  "content-type": "text/markdown; charset=utf-8",
  "vary": "Accept, Accept-Language",
  "x-content-type-options": "nosniff",
};

export async function GET(request: Request): Promise<Response> {
  const notFound = () => new Response("No public Markdown page was found.\n", { status: 404, headers });
  const original = URL.parse(request.headers.get("x-suncoast-original-request-url") ?? "");
  if (!original || original.protocol !== "https:" || original.pathname === AGENT_MARKDOWN_ROUTE
    || !wantsAgentMarkdown(request.headers.get("accept"))) return notFound();

  try {
    const markdown = await readPublicPageMarkdown(original, request.headers.get("accept-language"));
    return markdown ? new Response(`${markdown}\n`, { headers }) : notFound();
  } catch (error) {
    if (error instanceof URIError) return notFound();
    return new Response("Public Markdown is temporarily unavailable.\n", { status: 503, headers });
  }
}
