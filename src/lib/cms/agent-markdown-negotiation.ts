export const AGENT_MARKDOWN_ROUTE = "/api/cms/agent-markdown";
const MARKDOWN = "text/markdown";
export function wantsAgentMarkdown(accept: string | null): boolean {
  let markdown = 0;
  let html = 0;
  for (const range of (accept ?? "").toLowerCase().split(",")) {
    const [type, ...params] = range.split(";").map(part => part.trim());
    const weight = params.find(part => /^q\s*=/.test(part));
    const quality = weight ? Number(weight.split("=")[1]?.trim()) : 1;
    if (!Number.isFinite(quality) || quality <= 0 || quality > 1) continue;
    if (type === MARKDOWN) markdown = Math.max(markdown, quality);
    if (type === "text/html" || type === "application/xhtml+xml") html = Math.max(html, quality);
  }
  return markdown > 0 && markdown >= html;
}
