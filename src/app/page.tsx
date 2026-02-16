import AppShellClient from "./AppShellClient";
import {
  fetchAppShellContent,
  fetchAppShellOriginContent,
  type AppShellContent,
} from "@lib/cms/directus";

export const runtime = "edge";

function hasRenderableContent(content: AppShellContent): boolean {
  return Boolean(content.hero) || content.sections.length > 0;
}

export default async function HomePage() {
  const cachedContent = await fetchAppShellContent();

  const content = hasRenderableContent(cachedContent)
    ? cachedContent
    : await fetchAppShellOriginContent();

  return <AppShellClient initialContent={content} />;
}
