import AppShellClient from "./AppShellClient";
import {
  fetchAppShellContent,
  fetchAppShellOriginContent,
  type AppShellContent,
} from "@lib/cms/directus";

export const dynamic = "force-dynamic";

function hasRenderableContent(content: AppShellContent): boolean {
  return Boolean(content.hero) || content.sections.length > 0;
}

function allowRuntimeOriginFallback(): boolean {
  const value = process.env.DIRECTUS_CACHE_ALLOW_RUNTIME_REFRESH;
  if (!value) {
    return false;
  }

  const normalized = value.trim().toLowerCase();
  return ["1", "true", "yes", "on"].includes(normalized);
}

export default async function HomePage() {
  const cachedContent = await fetchAppShellContent();

  const shouldUseOriginFallback =
    allowRuntimeOriginFallback() && !hasRenderableContent(cachedContent);
  const content = shouldUseOriginFallback
    ? await fetchAppShellOriginContent()
    : cachedContent;

  return <AppShellClient initialContent={content} />;
}
