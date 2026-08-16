#!/usr/bin/env node

import fs from "node:fs/promises";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { parse } = require("next/dist/compiled/node-html-parser");

const DEFAULT_URL = "https://www.suncoast.systems/";
const VOID_TAGS = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "param",
  "source",
  "track",
  "wbr",
]);
const RAW_TEXT_TAGS = new Set(["script", "style", "textarea", "title"]);
const BLOCK_TAGS = new Set([
  "address",
  "article",
  "aside",
  "blockquote",
  "div",
  "dl",
  "fieldset",
  "footer",
  "form",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "header",
  "hr",
  "main",
  "nav",
  "ol",
  "p",
  "pre",
  "section",
  "table",
  "ul",
]);

function parseArgs(argv) {
  const options = { file: "", url: "", json: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--file") {
      options.file = argv[index + 1] ?? "";
      index += 1;
    } else if (arg === "--url") {
      options.url = argv[index + 1] ?? "";
      index += 1;
    } else if (arg === "--json") {
      options.json = true;
    } else if (arg === "--help" || arg === "-h") {
      printHelp();
      process.exit(0);
    }
  }
  return options;
}

function printHelp() {
  console.log(`Usage:
  node scripts/diagnose-hydration-page.mjs [--url https://www.suncoast.systems/]
  node scripts/diagnose-hydration-page.mjs --file /tmp/page.html

Checks the initial HTML for common React document hydration mismatch causes:
  - Cloudflare automatic JavaScript Detections injection before hydration
  - missing Cache-Control no-transform on fetched HTML
  - invalid or browser-repaired CMS HTML patterns
  - duplicate ids inside the CMS root`);
}

async function readInput(options) {
  if (options.file) {
    return {
      source: options.file,
      html: await fs.readFile(options.file, "utf8"),
      headers: {},
      status: 0,
    };
  }

  const source = options.url || DEFAULT_URL;
  const response = await fetch(source, {
    headers: {
      accept: "text/html,application/xhtml+xml",
      "user-agent": "suncoast-hydration-diagnostic/1.0",
    },
    redirect: "follow",
  });
  const headers = {};
  for (const [key, value] of response.headers.entries()) {
    headers[key.toLowerCase()] = value;
  }
  return {
    source,
    html: await response.text(),
    headers,
    status: response.status,
  };
}

function hasCacheControlDirective(cacheControl, directive) {
  const expected = directive.trim().toLowerCase();
  return cacheControl
    .split(",")
    .map((part) => part.trim().toLowerCase())
    .includes(expected);
}

function findDuplicateIds(root) {
  const counts = new Map();
  for (const element of root.querySelectorAll("[id]")) {
    const id = element.getAttribute("id")?.trim();
    if (!id) continue;
    counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  return [...counts.entries()]
    .filter(([, count]) => count > 1)
    .map(([id, count]) => ({ id, count }));
}

function findCmsMarkupIssues(html) {
  const issues = [];
  const stack = [];
  const tokenPattern = /<!--[\s\S]*?-->|<!doctype\b[^>]*>|<\/?([A-Za-z][A-Za-z0-9:-]*)\b[^>]*>/gi;
  let match;

  while ((match = tokenPattern.exec(html))) {
    const token = match[0];
    const tagName = match[1]?.toLowerCase();
    if (!tagName || token.startsWith("<!--") || token.toLowerCase().startsWith("<!doctype")) {
      continue;
    }

    const isClosing = /^<\//.test(token);
    const selfClosing = /\/>$/.test(token) || VOID_TAGS.has(tagName);

    if (!isClosing) {
      const openParagraph = [...stack].reverse().find((entry) => entry.tagName === "p");
      if (openParagraph && BLOCK_TAGS.has(tagName)) {
        issues.push({
          type: "invalid_nesting",
          message: `<${tagName}> appears inside <p>; browsers repair this before React hydrates.`,
          offset: match.index,
        });
      }
      if (!selfClosing && RAW_TEXT_TAGS.has(tagName)) {
        const closingPattern = new RegExp(`</${tagName}\\s*>`, "gi");
        closingPattern.lastIndex = tokenPattern.lastIndex;
        const closingMatch = closingPattern.exec(html);
        if (closingMatch) {
          tokenPattern.lastIndex = closingMatch.index + closingMatch[0].length;
        } else {
          issues.push({
            type: "unclosed_tag",
            message: `Unclosed <${tagName}>.`,
            offset: match.index,
          });
        }
        continue;
      }
      if (!selfClosing && !RAW_TEXT_TAGS.has(tagName)) {
        stack.push({ tagName, offset: match.index });
      }
      continue;
    }

    const last = stack.pop();
    if (!last) {
      issues.push({
        type: "unexpected_close",
        message: `Unexpected closing </${tagName}>.`,
        offset: match.index,
      });
      continue;
    }
    if (last.tagName !== tagName) {
      issues.push({
        type: "mismatched_close",
        message: `Expected </${last.tagName}> before </${tagName}>.`,
        offset: match.index,
      });
      const matchingIndex = stack.map((entry) => entry.tagName).lastIndexOf(tagName);
      if (matchingIndex >= 0) {
        stack.splice(matchingIndex);
      }
    }
  }

  for (const entry of stack.reverse()) {
    issues.push({
      type: "unclosed_tag",
      message: `Unclosed <${entry.tagName}>.`,
      offset: entry.offset,
    });
  }

  return issues;
}

function buildReport(input) {
  const documentRoot = parse(input.html, { script: true, style: true, pre: true });
  const cmsRoot = documentRoot.querySelector("#cms-root");
  const cacheControl = input.headers["cache-control"] ?? "";
  const cfAutoJsdInjected =
    /__CF\$cv|\/cdn-cgi\/challenge-platform\/scripts\/jsd\/main\.js|challenge-platform\/scripts\/jsd\/main\.js/i
      .test(input.html);
  const manualJsdApiPresent =
    /app-cloudflare-jsd-api|\/cdn-cgi\/challenge-platform\/scripts\/jsd\/api\.js/i
      .test(input.html);
  const bodyScripts = documentRoot
    .querySelectorAll("body script")
    .map((script, index) => ({
      index,
      id: script.getAttribute("id") ?? "",
      src: script.getAttribute("src") ?? "",
      cloudflareAutoJsd: /__CF\$cv|challenge-platform\/scripts\/jsd\/main\.js/i.test(
        script.textContent,
      ),
    }));
  const cmsModules = cmsRoot
    ? cmsRoot
        .querySelectorAll("[data-cms-module-key]")
        .map((element) => element.getAttribute("data-cms-module-key") ?? "")
        .filter(Boolean)
    : [];
  const cmsIssues = cmsRoot ? findCmsMarkupIssues(cmsRoot.innerHTML) : [];
  const duplicateIds = cmsRoot ? findDuplicateIds(cmsRoot) : [];

  return {
    source: input.source,
    status: input.status,
    cacheControl,
    hasNoTransform: hasCacheControlDirective(cacheControl, "no-transform"),
    cfAutoJsdInjected,
    manualJsdApiPresent,
    openObserveMentions: (input.html.match(/openobserve/gi) ?? []).length,
    cms: {
      present: Boolean(cmsRoot),
      cacheKey: cmsRoot?.getAttribute("data-cache-key") ?? "",
      contentHash: cmsRoot?.getAttribute("data-content-hash") ?? "",
      siteTag: cmsRoot?.getAttribute("data-site-tag") ?? "",
      buildStamp: cmsRoot?.getAttribute("data-shell-build-stamp") ?? "",
      modules: cmsModules,
      duplicateIds,
      issues: cmsIssues,
    },
    bodyScripts,
  };
}

function reportHasFailure(report) {
  if (!report.cms.present) return true;
  if (report.cms.issues.length > 0) return true;
  if (report.cms.duplicateIds.length > 0) return true;
  return false;
}

function printReport(report) {
  console.log(`Source: ${report.source}`);
  if (report.status) {
    console.log(`HTTP status: ${report.status}`);
  }
  console.log(`Cache-Control: ${report.cacheControl || "(not captured)"}`);
  console.log(`Cache-Control no-transform: ${report.hasNoTransform ? "yes" : "no"}`);
  console.log(`Cloudflare automatic JSD injected: ${report.cfAutoJsdInjected ? "yes" : "no"}`);
  console.log(`Cloudflare manual JSD API present: ${report.manualJsdApiPresent ? "yes" : "no"}`);
  console.log(`OpenObserve mentions in initial HTML: ${report.openObserveMentions}`);
  console.log(`CMS root present: ${report.cms.present ? "yes" : "no"}`);
  if (report.cms.present) {
    console.log(`CMS cache key: ${report.cms.cacheKey}`);
    console.log(`CMS content hash: ${report.cms.contentHash}`);
    console.log(`CMS site tag: ${report.cms.siteTag}`);
    console.log(`CMS build stamp: ${report.cms.buildStamp}`);
    console.log(`CMS module keys: ${report.cms.modules.join(", ") || "(none)"}`);
  }

  const findings = [];
  if (!report.cms.present) {
    findings.push(["error", "Missing #cms-root."]);
  }
  for (const issue of report.cms.issues) {
    findings.push(["error", issue.message]);
  }
  for (const duplicate of report.cms.duplicateIds) {
    findings.push(["error", `Duplicate CMS id "${duplicate.id}" appears ${duplicate.count} times.`]);
  }
  if (report.cfAutoJsdInjected) {
    findings.push([
      "warn",
      "Cloudflare automatic JSD is present in the initial HTML; investigate it only if shared shell/content causes are ruled out.",
    ]);
  }
  if (report.cacheControl && !report.hasNoTransform) {
    findings.push([
      "warn",
      "Fetched response is missing Cache-Control no-transform, so Cloudflare may rewrite HTML.",
    ]);
  }
  if (findings.length === 0) {
    findings.push(["ok", "No initial HTML hydration risks found by this diagnostic."]);
  }

  console.log("Findings:");
  for (const [level, message] of findings) {
    console.log(`- [${level}] ${message}`);
  }
}

const options = parseArgs(process.argv.slice(2));
try {
  const input = await readInput(options);
  const report = buildReport(input);
  if (options.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    printReport(report);
  }
  process.exit(reportHasFailure(report) ? 1 : 0);
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(2);
}
