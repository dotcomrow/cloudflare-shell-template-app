import { publicHtmlToMarkdown } from "./agent-markdown";
import { fetchAppShellContent, fetchAppShellPublicPage } from "./directus";
import { normalizeCmsContentSlug, resolveCmsLanguageFromAcceptLanguage } from "./directus/cache-key";

export async function readPublicPageMarkdown(pageUrl: URL, acceptLanguage: string | null): Promise<string | null> {
  const slug = pageUrl.pathname === "/" ? "home" : normalizeCmsContentSlug(decodeURIComponent(pageUrl.pathname));
  if (!slug) return null;
  const page = await fetchAppShellPublicPage(slug);
  if (!page || page.path !== pageUrl.pathname
    || (page.canonicalUrl && URL.parse(page.canonicalUrl, pageUrl)?.origin !== pageUrl.origin)) return null;

  const languageCode = resolveCmsLanguageFromAcceptLanguage(acceptLanguage);
  const content = await fetchAppShellContent({ slug, languageCode });
  if (content.siteKey === "internal" || content.forceLoginForPageAccess || content.requiredRoleForPageAccess
    || /(^|[,\s])noindex([,\s]|$)/i.test(content.headRobots ?? "") || !content.renderedHtml.trim()) return null;

  return publicHtmlToMarkdown(content.renderedHtml, pageUrl) || null;
}
