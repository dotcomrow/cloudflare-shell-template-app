"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { type AppShellContent, type AppShellSection } from "@lib/cms/directus";

type PersistedPayload = {
  cachedAt: string;
  content: AppShellContent;
};

const CLIENT_CACHE_KEY = "suncoast:cms:app-shell:v1";

function asText(value: unknown, fallback = ""): string {
  if (typeof value === "string") {
    return value;
  }

  if (typeof value === "number") {
    return String(value);
  }

  return fallback;
}

function extractExtraFields(section: AppShellSection): Array<[string, string]> {
  const hiddenFields = new Set([
    "id",
    "title",
    "subtitle",
    "body",
    "cta_label",
    "cta_url",
    "updated_at",
    "sort",
    "slug",
  ]);

  return Object.entries(section)
    .filter(
      ([key, value]) =>
        !hiddenFields.has(key) && (typeof value === "string" || typeof value === "number"),
    )
    .slice(0, 4)
    .map(([key, value]) => [key, asText(value)]);
}

function formatTimestamp(value: string | undefined): string | null {
  if (!value) {
    return null;
  }

  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    return null;
  }

  return parsed.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function hasRenderableContent(content: AppShellContent): boolean {
  return Boolean(content.hero) || content.sections.length > 0;
}

function loadPersistedContent(): AppShellContent | null {
  try {
    const raw = localStorage.getItem(CLIENT_CACHE_KEY);
    if (!raw) {
      return null;
    }

    const parsed = JSON.parse(raw) as PersistedPayload;
    if (!parsed?.content) {
      return null;
    }

    return {
      ...parsed.content,
      source: "cache",
      cacheState: "hit-stale",
      error: "Using device-cached content while network cache is unavailable.",
    };
  } catch {
    return null;
  }
}

function persistContent(content: AppShellContent): void {
  try {
    const payload: PersistedPayload = {
      cachedAt: new Date().toISOString(),
      content,
    };
    localStorage.setItem(CLIENT_CACHE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore write errors for private browsing / device storage policies.
  }
}

export default function AppShellClient({
  initialContent,
}: {
  initialContent: AppShellContent;
}) {
  const [content, setContent] = useState<AppShellContent>(initialContent);
  const [usedDeviceCache, setUsedDeviceCache] = useState(false);

  useEffect(() => {
    if (hasRenderableContent(initialContent)) {
      persistContent(initialContent);
      return;
    }

    const fallback = loadPersistedContent();
    if (fallback) {
      setContent(fallback);
      setUsedDeviceCache(true);
    }
  }, [initialContent]);

  const heroTitle = asText(content.hero?.title, "Directus App Shell");
  const heroSubtitle = asText(
    content.hero?.subtitle,
    "Mobile-first Next.js shell powered by Cloudflare D1 + GraphQL cache.",
  );
  const heroBody = asText(
    content.hero?.body,
    "This app serves cached content from Cloudflare and only refreshes from Directus through scheduled jobs.",
  );
  const heroCtaLabel = asText(content.hero?.cta_label, "View Directus");
  const heroCtaHref = asText(content.hero?.cta_url, "#");
  const updatedAt = formatTimestamp(asText(content.hero?.updated_at));

  const cacheLabel = useMemo(() => {
    if (usedDeviceCache) {
      return "Source: device cache";
    }
    if (content.cacheState === "hit-fresh") {
      return "Source: Cloudflare D1 (fresh)";
    }
    if (content.cacheState === "hit-stale") {
      return "Source: Cloudflare D1 (stale)";
    }
    if (content.cacheState === "origin") {
      return "Source: origin";
    }
    return "Source: cache miss";
  }, [content.cacheState, usedDeviceCache]);

  return (
    <main className="shell">
      <div className="shell__backdrop" />
      <section className="shell__content">
        <header className="hero">
          <p className="hero__eyebrow">Suncoast Systems</p>
          <h1>{heroTitle}</h1>
          <p className="hero__subtitle">{heroSubtitle}</p>
          <p className="hero__body">{heroBody}</p>
          <div className="hero__actions">
            {heroCtaHref !== "#" ? (
              <Link className="button button--primary" href={heroCtaHref}>
                {heroCtaLabel}
              </Link>
            ) : (
              <span className="button button--disabled">{heroCtaLabel}</span>
            )}
            <span className="button button--ghost">{cacheLabel}</span>
            <span className="button button--ghost">Key: {content.cacheKey}</span>
          </div>
          <p className="hero__meta">
            {updatedAt ? `Content updated ${updatedAt}` : "Waiting for CMS update timestamp"}
          </p>
          {content.expiresAt ? (
            <p className="hero__meta">Cache expires {formatTimestamp(content.expiresAt) ?? content.expiresAt}</p>
          ) : null}
        </header>

        {content.error ? (
          <section className="notice">
            <h2>Content cache notice</h2>
            <p>{content.error}</p>
            <p>
              Trigger `POST /api/cache/refresh` on a schedule (or via Directus webhook) to keep D1
              content fresh.
            </p>
          </section>
        ) : null}

        <section className="sections">
          {content.sections.length > 0 ? (
            content.sections.map((section, index) => {
              const extras = extractExtraFields(section);

              return (
                <article className="section-card" key={asText(section.id, `section-${index}`)}>
                  <h2>{asText(section.title, `Section ${index + 1}`)}</h2>
                  {asText(section.subtitle) ? (
                    <p className="section-card__subtitle">{asText(section.subtitle)}</p>
                  ) : null}
                  {asText(section.body) ? <p>{asText(section.body)}</p> : null}
                  {asText(section.cta_url) ? (
                    <Link className="section-card__link" href={asText(section.cta_url)}>
                      {asText(section.cta_label, "Learn more")}
                    </Link>
                  ) : null}
                  {extras.length > 0 ? (
                    <dl className="section-card__meta">
                      {extras.map(([key, value]) => (
                        <div key={`${key}-${value}`}>
                          <dt>{key.replace(/_/g, " ")}</dt>
                          <dd>{value}</dd>
                        </div>
                      ))}
                    </dl>
                  ) : null}
                </article>
              );
            })
          ) : (
            <article className="section-card section-card--empty">
              <h2>No cached sections found</h2>
              <p>
                Seed the cache via the refresh endpoint, then this screen will render cached Directus
                rows without origin calls from user traffic.
              </p>
            </article>
          )}
        </section>
      </section>
    </main>
  );
}
