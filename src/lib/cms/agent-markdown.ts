import TurndownService from "turndown";

const OMITTED_TAGS = new Set([
  "ASIDE", "BUTTON", "FOOTER", "FORM", "HEADER", "IFRAME", "NAV", "NOSCRIPT",
  "SCRIPT", "STYLE", "SVG", "TEMPLATE",
]);

export function publicHtmlToMarkdown(html: string, origin: URL): string {
  const converter = new TurndownService({ headingStyle: "atx", bulletListMarker: "-", codeBlockStyle: "fenced" });
  converter.addRule("omitNonContent", {
    filter: node => OMITTED_TAGS.has(node.nodeName) || node.hasAttribute("hidden")
      || node.getAttribute("aria-hidden") === "true" || node.hasAttribute("data-cms-module-key")
      || node.hasAttribute("data-cms-request-template"),
    replacement: () => "",
  });
  converter.addRule("safeLinks", {
    filter: "a",
    replacement: (content, node) => {
      const href = node.getAttribute("href");
      const url = href ? URL.parse(href, origin) : null;
      return url && ["https:", "http:"].includes(url.protocol) && !url.username && !url.password && content
        ? `[${content}](<${url.href}>)` : content;
    },
  });
  return converter.turndown(html).trim();
}
