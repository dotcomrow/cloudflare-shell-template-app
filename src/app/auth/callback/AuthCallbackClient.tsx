"use client";

import { useEffect, useState } from "react";
import { ensureSuncoastAuth } from "@lib/auth/runtime";
import type { AuthRuntimeConfig } from "@lib/auth/types";

export default function AuthCallbackClient({ config }: { config: AuthRuntimeConfig }) {
  const [message, setMessage] = useState("Finishing sign-in...");

  useEffect(() => {
    let active = true;
    const auth = ensureSuncoastAuth(config);

    void auth
      .handleRedirectCallback(window.location.href)
      .then((result) => {
        if (!active) {
          return;
        }
        if (result.ok) {
          setMessage("Sign-in complete. Redirecting...");
          window.location.replace(result.returnTo || "/");
          return;
        }
        setMessage(result.error || "Unable to finish sign-in.");
      })
      .catch((error) => {
        if (!active) {
          return;
        }
        setMessage(error instanceof Error ? error.message : "Unable to finish sign-in.");
      });

    return () => {
      active = false;
    };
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
    config.profileReferrer,
    config.profileReferrerUriExternal,
    config.profileReferrerUriInternal,
    config.redirectUri,
    config.postLogoutRedirectUri,
  ]);

  return (
    <main
      style={{
        minHeight: "100svh",
        display: "grid",
        placeItems: "center",
        padding: "1rem",
      }}
    >
      <p style={{ margin: 0, fontFamily: "system-ui, -apple-system, Segoe UI, Roboto, Arial, sans-serif" }}>
        {message}
      </p>
    </main>
  );
}
