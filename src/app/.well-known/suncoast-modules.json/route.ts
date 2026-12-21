import { fetchPublishedShellContentItem } from "@lib/cms/directus";
import { nativeModuleResponse } from "@lib/cms/native-module-config";

export const dynamic = "force-dynamic";

export function GET(): Promise<Response> {
  return nativeModuleResponse(() => fetchPublishedShellContentItem("native-modules-v1"));
}
