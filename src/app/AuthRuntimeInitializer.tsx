"use client";

import { useEffect } from "react";
import { ensureSuncoastAuth } from "@lib/auth/runtime";
import type { AuthRuntimeConfig } from "@lib/auth/types";

export default function AuthRuntimeInitializer({ config }: { config: AuthRuntimeConfig }) {
  useEffect(() => {
    const auth = ensureSuncoastAuth(config);
    void auth.refreshSession();
  }, [
    config,
    config.enabled,
    config.clientId,
    config.scope,
    config.audience,
    config.gatewayUrl,
    config.gatewayAppSlug,
    config.gatewayCodeParam,
    config.gatewayStartPath,
    config.gatewayExchangePath,
    config.authorizationUrl,
    config.tokenUrl,
    config.userInfoUrl,
    config.logoutUrl,
    config.redirectUri,
    config.postLogoutRedirectUri,
  ]);

  return null;
}
