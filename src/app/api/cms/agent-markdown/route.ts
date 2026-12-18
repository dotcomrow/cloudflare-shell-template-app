import { publicHtmlToMarkdown } from "@lib/cms/agent-markdown";
import { AGENT_MARKDOWN_ROUTE, wantsAgentMarkdown } from "@lib/cms/agent-markdown-negotiation";
import { fetchAppShellContent, fetchAppShellPublicPage } from "@lib/cms/directus";
import { normalizeCmsContentSlug, resolveCmsLanguageFromAcceptLanguage } from "@lib/cms/directus/cache-key";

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
    const slug = original.pathname === "/" ? "home" : normalizeCmsContentSlug(decodeURIComponent(original.pathname));
    if (!slug) return notFound();
    const page = await fetchAppShellPublicPage(slug);
    if (!page || page.path !== original.pathname
      || (page.canonicalUrl && URL.parse(page.canonicalUrl, original)?.origin !== original.origin)) return notFound();
    const languageCode = resolveCmsLanguageFromAcceptLanguage(request.headers.get("accept-language"));
    const content = await fetchAppShellContent({ slug, languageCode });
    if (content.siteKey === "internal" || content.forceLoginForPageAccess || content.requiredRoleForPageAccess
      || /(^|[,\s])noindex([,\s]|$)/i.test(content.headRobots ?? "") || !content.renderedHtml.trim()) return notFound();

    const markdown = publicHtmlToMarkdown(content.renderedHtml, original);
    return markdown ? new Response(`${markdown}\n`, { headers }) : notFound();
  } catch (error) {
    if (error instanceof URIError) return notFound();
    return new Response("Public Markdown is temporarily unavailable.\n", { status: 503, headers });
  }
}
