import { templateSlotPattern } from "./constants";
import type { AppShellSection } from "./types";
import { encodeModuleProps, normalizeModuleProps } from "../modules/contract";
import { normalizeImageSource } from "./assets";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function asOptionalString(value: unknown): string | undefined {
  if (typeof value === "string") {
    return value;
  }
  if (typeof value === "number") {
    return String(value);
  }
  return undefined;
}

function parseJsonIfString(value: unknown): unknown {
  if (typeof value !== "string") {
    return value;
  }

  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

export function extractHomepageSections(blocksValue: unknown): AppShellSection[] {
  const parsedBlocks = parseJsonIfString(blocksValue);
  if (!Array.isArray(parsedBlocks)) {
    return [];
  }

  return parsedBlocks
    .map((block) => parseJsonIfString(block))
    .map((block) => {
      if (!isRecord(block)) {
        return null;
      }
      const slot = asOptionalString(block.slot) ?? asOptionalString(block.region);
      if (isRecord(block.item)) {
        const item = {
          ...(block.item as AppShellSection),
        };
        const resolvedSlot = slot ?? asOptionalString(item.slot) ?? asOptionalString(item.region);
        if (resolvedSlot) {
          item.slot = resolvedSlot;
        }
        return item;
      }
      const section = {
        ...(block as AppShellSection),
      };
      if (slot) {
        section.slot = slot;
      }
      return section;
    })
    .filter((block): block is AppShellSection => block !== null);
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function normalizeModuleKeyForClass(moduleKey: string): string {
  const normalized = moduleKey.toLowerCase().replace(/[^a-z0-9_-]+/g, "-");
  return normalized.replace(/^-+/, "").replace(/-+$/, "") || "module";
}

function stableModuleInstanceId(section: AppShellSection, moduleKey: string): string {
  const sectionId = asOptionalString(section.id)?.trim();
  if (sectionId) return `cms-section:${sectionId}`;
  const templateKey = asOptionalString(section.template_key)?.trim();
  const slot = resolveSlotName(section);
  return `cms-module:${moduleKey}:${templateKey || slot || "default"}`;
}

function renderModulePlaceholder(section: AppShellSection): string | null {
  const moduleKey = asOptionalString(section.module_key)?.trim();
  if (!moduleKey) {
    return null;
  }

  const rawProps = parseJsonIfString(section.props_json);
  const encodedProps = encodeModuleProps(normalizeModuleProps(rawProps));
  const classKey = normalizeModuleKeyForClass(moduleKey);
  const instanceId = stableModuleInstanceId(section, moduleKey);
  return `<div class="cms-module-slot cms-module-slot--${escapeHtml(classKey)}" data-cms-module-key="${escapeHtml(moduleKey)}" data-shell-module-instance-id="${escapeHtml(instanceId)}" data-cms-module-props="${escapeHtml(encodedProps)}"></div>`;
}

function renderSectionHtml(section: AppShellSection): string {
  const renderedHtml = asOptionalString(section.rendered_html);
  if (renderedHtml && renderedHtml.trim()) {
    return renderedHtml;
  }

  const moduleHtml = renderModulePlaceholder(section);
  if (moduleHtml) {
    return moduleHtml;
  }

  const title =
    asOptionalString(section.title) ??
    asOptionalString(section.headline);
  const subtitle = asOptionalString(section.subtitle) ?? asOptionalString(section.subheadline);
  const body = asOptionalString(section.body);
  const ctaUrl = asOptionalString(section.cta_url);
  const ctaLabel = asOptionalString(section.cta_label);
  const imageUrl = normalizeImageSource(section.image_url) ?? normalizeImageSource(section.background_image);
  const imageAlt = asOptionalString(section.image_alt) ?? title ?? "";

  const parts: string[] = ['<article class="cms-section">'];
  if (imageUrl) {
    parts.push(
      `<p class="cms-section-media"><img src="${escapeHtml(imageUrl)}" alt="${escapeHtml(imageAlt)}" loading="lazy" decoding="async"/></p>`,
    );
  }
  if (title) {
    parts.push(`<h2>${escapeHtml(title)}</h2>`);
  }
  if (subtitle) {
    parts.push(`<p class="cms-section-subtitle">${escapeHtml(subtitle)}</p>`);
  }
  if (body) {
    parts.push(`<div class="cms-section-body">${body}</div>`);
  }
  if (ctaUrl && ctaLabel) {
    parts.push(
      `<p class="cms-section-cta"><a href="${escapeHtml(ctaUrl)}">${escapeHtml(ctaLabel)}</a></p>`,
    );
  }
  parts.push("</article>");
  return parts.join("");
}

function resolveSlotName(section: AppShellSection): string | undefined {
  const candidate = (asOptionalString(section.slot) ?? asOptionalString(section.region))
    ?.trim()
    .toLowerCase();

  if (!candidate) {
    return undefined;
  }
  return /^[a-z_][a-z0-9_-]*$/.test(candidate) ? candidate : undefined;
}

function renderHeroHtml(hero: AppShellSection | null): string {
  if (!hero) {
    return "";
  }

  const title = asOptionalString(hero.title);
  const subtitle = asOptionalString(hero.subtitle);
  const body = asOptionalString(hero.body);
  const imageUrl = normalizeImageSource(hero.image_url) ?? normalizeImageSource(hero.background_image);
  const imageAlt = asOptionalString(hero.image_alt) ?? title ?? "";

  const parts: string[] = ['<section class="cms-hero">'];
  if (imageUrl) {
    parts.push(
      `<div class="cms-hero-media"><img src="${escapeHtml(imageUrl)}" alt="${escapeHtml(imageAlt)}" loading="eager" decoding="async"/></div>`,
    );
  }
  if (title) {
    parts.push(`<h1>${escapeHtml(title)}</h1>`);
  }
  if (subtitle) {
    parts.push(`<p class="cms-hero-subtitle">${escapeHtml(subtitle)}</p>`);
  }
  if (body) {
    parts.push(`<div class="cms-hero-body">${body}</div>`);
  }
  parts.push("</section>");
  return parts.join("");
}

function buildSlotHtmlMap(
  hero: AppShellSection | null,
  sections: AppShellSection[],
): Record<string, string> {
  const slotMap: Record<string, string[]> = {};
  const hasConfiguredHeroSlot = sections.some((section) => resolveSlotName(section) === "hero");
  const pushSlot = (slot: string, html: string) => {
    if (!slotMap[slot]) {
      slotMap[slot] = [];
    }
    slotMap[slot].push(html);
  };

  const heroHtml = renderHeroHtml(hero);
  if (heroHtml && !hasConfiguredHeroSlot) {
    pushSlot("hero", heroHtml);
  }

  sections.forEach((section) => {
    const slot = resolveSlotName(section);
    if (!slot) {
      return;
    }
    pushSlot(slot, renderSectionHtml(section));
  });
  if (!slotMap.hero && heroHtml) {
    slotMap.hero = [heroHtml];
  }

  return Object.fromEntries(
    Object.entries(slotMap).map(([slot, htmlList]) => [slot, htmlList.join("")]),
  );
}

export function renderDefaultPageHtml(hero: AppShellSection | null, sections: AppShellSection[]): string {
  const slotMap = buildSlotHtmlMap(hero, sections);
  return `
    <main class="cms-page">
      ${slotMap.hero ?? ""}
      <section class="cms-main">${slotMap.main ?? ""}</section>
    </main>
  `.trim();
}

export function renderLayoutTemplateHtml(
  templateHtml: string,
  hero: AppShellSection | null,
  sections: AppShellSection[],
): string {
  const slotMap = buildSlotHtmlMap(hero, sections);
  return templateHtml.replace(templateSlotPattern, (_, rawSlot: string) => {
    const slot = rawSlot.toLowerCase();
    return slotMap[slot] ?? "";
  });
}
