import { readGraphQLResponseBody } from "./graphql-response";

export const CHANGELOG_FEED_URL = "https://raw.githubusercontent.com/dotcomrow/.github/main/changelog/feed.json";
const MAX_BYTES = 1_048_576;
const MAX_AGE_MS = 300_000;
const MAX_STALE_MS = 86_400_000;
const TYPE_LABELS = {
  feature: "New", improvement: "Improved", fix: "Fixed", security: "Security",
  performance: "Performance", breaking: "Breaking change", other: "Other",
} as const;
const FILTER_LABELS = {
  all: "All changes", feature: "New features", improvement: "Improvements",
  fix: "Fixes", security: "Security", performance: "Performance",
  breaking: "Breaking changes", other: "Other",
} as const;
type ChangeType = keyof typeof TYPE_LABELS;
type Change = { type_key: ChangeType; title: string; description?: string };
type Entry = {
  slug: string; product_key: string; product_label: string; version: string;
  title: string; summary: string; released_at: string; changes: Change[];
};
type Query = { type: string; product: string; q: string; page: number; limit: number };
type FeedSnapshot = { entries: Entry[]; stale: boolean };
const record = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const knownType = (v: unknown): v is ChangeType =>
  typeof v === "string" && Object.prototype.hasOwnProperty.call(TYPE_LABELS, v);
function str(v: unknown, max: number): string {
  if (typeof v !== "string" || v.length > max || !v.trim() || /[\u0000-\u001f\u007f]/.test(v)) throw new Error("invalid_feed");
  return v;
}
export function parseChangelogFeed(raw: unknown): Entry[] {
  if (!record(raw) || raw.schema_version !== 1 || !Array.isArray(raw.entries)) throw new Error("invalid_feed");
  const seen = new Set<string>();
  return raw.entries.map((v): Entry => {
    if (!record(v) || !Array.isArray(v.changes) || v.changes.length === 0 || v.changes.length > 50) throw new Error("invalid_feed");
    const slug = str(v.slug, 140), product_key = str(v.product_key, 80);
    const version = str(v.version, 40), released_at = str(v.released_at, 32);
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*-[a-f0-9]{12}$/.test(slug) || seen.has(slug) ||
        !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(product_key) ||
        !/^(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})$/.test(version) ||
        !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(released_at) ||
        !Number.isFinite(Date.parse(released_at))) throw new Error("invalid_feed");
    seen.add(slug);
    return {
      slug, product_key, version, released_at,
      product_label: str(v.product_label, 100), title: str(v.title, 160), summary: str(v.summary, 1000),
      changes: v.changes.map((c: unknown): Change => {
        if (!record(c) || !knownType(c.type_key)) throw new Error("invalid_feed");
        return { type_key: c.type_key, title: str(c.title, 200),
          ...(c.description === undefined ? {} : { description: str(c.description, 1500) }) };
      }),
    };
  }).sort((a, b) => Date.parse(b.released_at) - Date.parse(a.released_at) || a.slug.localeCompare(b.slug));
}

// Cache only validated plain data, never cross-request promises/streams.
// A warm Worker can use its last known good snapshot during an outage.
export function createChangelogFeedLoader(
  fetcher: typeof fetch = (...args) => fetch(...args), now: () => number = Date.now,
) {
  let cached: { entries: Entry[]; fetchedAt: number } | undefined;
  let retryAfter = 0;
  return async (): Promise<FeedSnapshot> => {
    const started = now();
    if (cached && started - cached.fetchedAt < MAX_AGE_MS) return { entries: cached.entries, stale: false };
    if (started < retryAfter) {
      if (cached && started - cached.fetchedAt <= MAX_STALE_MS) return { entries: cached.entries, stale: true };
      throw new Error("service_unavailable");
    }
    try {
      const response = await fetcher(CHANGELOG_FEED_URL, {
        method: "GET", redirect: "manual", headers: { accept: "application/json, text/plain" },
        signal: AbortSignal.timeout(5000),
      });
      if (!response.ok) {
        await response.body?.cancel();
        throw new Error("service_unavailable");
      }
      // GitHub raw JSON uses text/plain. Parse explicitly and enforce size.
      const entries = parseChangelogFeed(JSON.parse(await readGraphQLResponseBody(response, { maxResponseBytes: MAX_BYTES })));
      cached = { entries, fetchedAt: now() };
      retryAfter = 0;
      return { entries, stale: false };
    } catch {
      retryAfter = now() + 30_000;
      if (cached && now() - cached.fetchedAt <= MAX_STALE_MS) return { entries: cached.entries, stale: true };
      throw new Error("service_unavailable");
    }
  };
}
export const loadChangelogFeed = createChangelogFeedLoader();
function single(v: unknown, field: string, max: number): string {
  if (v === undefined || v === null || v === "") return "";
  if (typeof v !== "string" || v.length > max || /[\u0000-\u001f\u007f]/.test(v)) throw new Error("invalid_" + field);
  return v.trim();
}
function integer(v: unknown, fallback: number, max: number, field: string): number {
  if (v === undefined || v === null || v === "") return fallback;
  const n = typeof v === "number" ? v : typeof v === "string" && /^\d+$/.test(v) ? Number(v) : NaN;
  if (!Number.isSafeInteger(n) || n < 1 || n > max) throw new Error("invalid_" + field);
  return n;
}
export function normalizeChangelogQuery(input: Record<string, unknown>): Query {
  if (Object.keys(input).some(k => !["type", "product", "q", "page", "limit"].includes(k))) throw new Error("unsupported_query_field");
  const type = single(input.type, "type", 24) || "all", product = single(input.product, "product", 80);
  if (type !== "all" && !knownType(type)) throw new Error("invalid_type");
  if (product && !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(product)) throw new Error("invalid_product");
  return { type, product, q: single(input.q, "q", 200), page: integer(input.page, 1, 100_000, "page"),
    limit: integer(input.limit, 10, 50, "limit") };
}
function href(q: Query, override: Partial<Query> = {}): string {
  const state = { ...q, ...override }, params = new URLSearchParams();
  if (state.type !== "all") params.set("type", state.type);
  if (state.product) params.set("product", state.product);
  if (state.q) params.set("q", state.q);
  if (state.page > 1) params.set("page", String(state.page));
  const query = params.toString();
  return "/changelog" + (query ? "?" + query : "");
}
const monthFormat = new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
const dateFormat = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
// The CMS template renderer performs raw substitution, including repeated passes.
// Encode HTML and template delimiters at the presentation boundary, not in storage/search.
function escapeTemplateText(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;").replaceAll("'", "&#39;").replaceAll("{", "&#123;").replaceAll("}", "&#125;");
}
function release(e: Entry, changes: Change[]) {
  return {
    slug: e.slug, product_key: e.product_key, product_label: escapeTemplateText(e.product_label),
    version: e.version, title: escapeTemplateText(e.title), summary: escapeTemplateText(e.summary),
    date: dateFormat.format(new Date(e.released_at)), datetime: e.released_at,
    changes: changes.map(c => ({ type_key: c.type_key, type_label: TYPE_LABELS[c.type_key], title: escapeTemplateText(c.title),
      ...(c.description === undefined ? {} : { description: escapeTemplateText(c.description) }) })),
  };
}
export function buildChangelogResult(snapshot: FeedSnapshot, q: Query, unavailable = false) {
  const products = new Map<string, string>();
  for (const e of snapshot.entries) if (!products.has(e.product_key)) products.set(e.product_key, e.product_label);
  const search = q.q.toLowerCase();
  const matches = snapshot.entries.flatMap(e => {
    if (q.product && q.product !== e.product_key) return [];
    const changes = q.type === "all" ? e.changes : e.changes.filter(c => c.type_key === q.type);
    if (!changes.length) return [];
    const text = [e.title, e.summary, e.product_label, e.version, ...changes.flatMap(c => [c.title, c.description ?? ""])].join(" ").toLowerCase();
    if (search && !text.includes(search)) return [];
    return [release(e, changes)];
  });
  const total = matches.length, pageCount = Math.max(1, Math.ceil(total / q.limit));
  const page = Math.min(q.page, pageCount), offset = (page - 1) * q.limit;
  const items = matches.slice(offset, offset + q.limit);
  const groups: { label: string; releases: typeof items }[] = [];
  for (const item of items) {
    const label = monthFormat.format(new Date(item.datetime));
    if (groups[groups.length - 1]?.label !== label) groups.push({ label, releases: [] });
    groups[groups.length - 1].releases.push(item);
  }
  return {
    ok: !unavailable, stale: snapshot.stale, ...(unavailable ? { error: "service_unavailable" } : {}),
    items, groups,
    // Values exposed to HTML attributes are validated and encoded; templates must not interpolate raw request query text.
    selected: { type: q.type, product: q.product, q: escapeTemplateText(q.q) },
    has_pagination: pageCount > 1,
    filters: Object.entries(FILTER_LABELS).map(([value, label]) => ({
      value, label, href: href(q, { type: value, page: 1 }),
    })),
    products: [...products].map(([value, label]) => ({ value, label }))
      .sort((a, b) => a.label.localeCompare(b.label) || a.value.localeCompare(b.value))
      .map(p => ({ ...p, label: escapeTemplateText(p.label) })),
    clear_href: "/changelog",
    pagination: {
      count: items.length, total, limit: q.limit, offset, page, page_count: pageCount,
      label: "Page " + page + " of " + pageCount,
      ...(page > 1 ? { previous_href: href(q, { page: page - 1 }) } : {}),
      ...(page < pageCount ? { next_href: href(q, { page: page + 1 }) } : {}),
    },
  };
}
export function unavailableChangelogResult(input: Record<string, unknown> = {}) {
  let query: Query;
  try { query = normalizeChangelogQuery(input); } catch { query = normalizeChangelogQuery({}); }
  return buildChangelogResult({ entries: [], stale: false }, query, true);
}
export async function requestChangelog(
  input: Record<string, unknown>, loader: () => Promise<FeedSnapshot> = loadChangelogFeed,
) {
  const query = normalizeChangelogQuery(input);
  return buildChangelogResult(await loader(), query);
}
