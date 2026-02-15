import Link from "next/link";
import { fetchAppShellContent, type AppShellSection } from "@lib/cms/directus";

export const runtime = "edge";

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
    .filter(([key, value]) => !hiddenFields.has(key) && (typeof value === "string" || typeof value === "number"))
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

export default async function HomePage() {
  const content = await fetchAppShellContent();
  const heroTitle = asText(content.hero?.title, "Directus App Shell");
  const heroSubtitle = asText(
    content.hero?.subtitle,
    "Mobile-first Next.js shell powered by Cloudflare GraphQL service bindings.",
  );
  const heroBody = asText(
    content.hero?.body,
    "Configure your collection, slug, and fields in Terraform, and this screen will render CMS data directly.",
  );
  const heroCtaLabel = asText(content.hero?.cta_label, "View Directus");
  const heroCtaHref = asText(content.hero?.cta_url, "#");
  const updatedAt = formatTimestamp(asText(content.hero?.updated_at));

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
            <span className="button button--ghost">Collection: {content.collection}</span>
          </div>
          <p className="hero__meta">
            {updatedAt ? `Content updated ${updatedAt}` : "Waiting for CMS update timestamp"}
          </p>
        </header>

        {content.error ? (
          <section className="notice">
            <h2>Unable to load CMS content</h2>
            <p>{content.error}</p>
            <p>
              Check `DIRECTUS_CLIENT_ID`, `DIRECTUS_CLIENT_SECRET`, and your collection query
              variables in Terraform.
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
              <h2>No sections found yet</h2>
              <p>
                Add rows in your Directus collection and this area will populate automatically on
                the next request.
              </p>
            </article>
          )}
        </section>
      </section>
    </main>
  );
}
