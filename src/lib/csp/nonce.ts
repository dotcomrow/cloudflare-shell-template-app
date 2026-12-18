type GlobalWithCspNonce = typeof globalThis & {
  __SUNCOAST_CSP_NONCE__?: unknown;
  __webpack_nonce__?: unknown;
};

export function normalizeCspNonce(value: unknown): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }

  const normalized = value.trim();
  if (!normalized || /[\s<>"'`]/.test(normalized)) {
    return undefined;
  }

  return normalized;
}

export function shouldEnforceShellTrustedTypes(): boolean {
  return process.env.NODE_ENV !== "development"
    && process.env.DIRECTUS_CONTENT_SITE_KEY === "external"
    && process.env.DIRECTUS_CONTENT_RELEASE_CHANNEL === "preview"
    && process.env.APP_AUTH_APP_SLUG === "www-preview";
}

export function buildCspNonceBootstrapScript(
  nonce: string | undefined,
  trustedTypesEnabled = false,
): string {
  const nonceJson = JSON.stringify(normalizeCspNonce(nonce) ?? "");

  return `(function () {
  var nonce = ${nonceJson};
  if (!nonce || typeof globalThis === "undefined") return;
  globalThis.__SUNCOAST_CSP_NONCE__ = nonce;
  globalThis.__webpack_nonce__ = nonce;

  // These callers are owned by Workbox, OpenObserve, and Cloudflare. Keep the
  // compatibility policy limited to their exact URLs and never convert HTML or code.
  globalThis.__SUNCOAST_TRUSTED_TYPES_ENABLED__ = ${trustedTypesEnabled};
  if (globalThis.__SUNCOAST_TRUSTED_TYPES_ENABLED__ && globalThis.trustedTypes && !globalThis.trustedTypes.defaultPolicy) {
    globalThis.trustedTypes.createPolicy("default", {
      createScriptURL: function (value, _type, sink) {
        var url = new URL(value, location.href);
        if (url.origin !== location.origin || url.username || url.password || url.hash) return null;
        if (sink === "ServiceWorkerContainer register" && url.pathname === "/sw.js" && !url.search) {
          return url.href;
        }
        if (sink === "Worker constructor" && url.pathname === "/openobserve/openobserve-rum-worker.js" && !url.search) {
          return url.href;
        }
        if (sink === "HTMLScriptElement src"
            && url.pathname === "/cdn-cgi/challenge-platform/scripts/precursor/main.js"
            && (!url.search || /^\\?ray=[a-f0-9]+$/i.test(url.search))) {
          return url.href;
        }
        return null;
      }
    });
  }
  try {
    __webpack_nonce__ = nonce;
  } catch (error) {
  }
})();`;
}

export function readClientCspNonce(): string | undefined {
  const globalNonce = normalizeCspNonce(
    (globalThis as GlobalWithCspNonce).__SUNCOAST_CSP_NONCE__,
  );
  if (globalNonce) {
    return globalNonce;
  }

  const webpackNonce = normalizeCspNonce(
    (globalThis as GlobalWithCspNonce).__webpack_nonce__,
  );
  if (webpackNonce) {
    return webpackNonce;
  }

  if (typeof document === "undefined") {
    return undefined;
  }

  const scriptWithNonce = Array.from(document.querySelectorAll("script")).find(
    (candidate) => Boolean((candidate as HTMLScriptElement).nonce),
  ) as HTMLScriptElement | undefined;
  const scriptNonce = normalizeCspNonce(scriptWithNonce?.nonce);
  if (scriptNonce) {
    return scriptNonce;
  }

  const metaWithNonce = document.querySelector<HTMLMetaElement>('meta[name="csp-nonce"]');
  return normalizeCspNonce(metaWithNonce?.content);
}
