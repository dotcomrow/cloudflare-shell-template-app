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

export function buildCspNonceBootstrapScript(nonce: string | undefined): string {
  const nonceJson = JSON.stringify(normalizeCspNonce(nonce) ?? "");

  return `(function () {
  var nonce = ${nonceJson};
  if (!nonce || typeof globalThis === "undefined") return;
  globalThis.__SUNCOAST_CSP_NONCE__ = nonce;
  globalThis.__webpack_nonce__ = nonce;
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
