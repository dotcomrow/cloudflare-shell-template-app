import { resolveAuthRuntimeConfig } from "@lib/auth/runtimeConfig";
import AuthCallbackClient from "./AuthCallbackClient";

export const dynamic = "force-dynamic";

export default function AuthCallbackPage() {
  const config = resolveAuthRuntimeConfig();
  return <AuthCallbackClient config={config} />;
}
