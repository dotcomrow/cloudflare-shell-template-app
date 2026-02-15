import AppShellClient from "./AppShellClient";
import { fetchAppShellContent } from "@lib/cms/directus";

export const runtime = "edge";

export default async function HomePage() {
  const content = await fetchAppShellContent();
  return <AppShellClient initialContent={content} />;
}
