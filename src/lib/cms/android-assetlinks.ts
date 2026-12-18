const APP_LINK_RELATION = "delegate_permission/common.handle_all_urls";
const ANDROID_PACKAGE = /^[A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z][A-Za-z0-9_]*)+$/;
const HOST_AUTHORITY = /^(?:[a-z0-9.-]+|\[[a-f0-9:.]+\])(?::[0-9]+)?$/i;
const SHA256_HEX = /^[0-9A-F]{64}$/i;
const SHA256_COLON_HEX = /^(?:[0-9A-F]{2}:){31}[0-9A-F]{2}$/i;
const RESPONSE_HEADERS = {
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
};

type AndroidAssetLinkStatement = {
  relation: [typeof APP_LINK_RELATION];
  target: {
    namespace: "android_app";
    package_name: string;
    sha256_cert_fingerprints: string[];
  };
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeFingerprint(value: unknown): string {
  const fingerprint = typeof value === "string" ? value.trim() : "";
  if (SHA256_COLON_HEX.test(fingerprint)) return fingerprint.toUpperCase();
  if (SHA256_HEX.test(fingerprint)) {
    return fingerprint.toUpperCase().replace(/(..)(?=.)/g, "$1:");
  }
  throw new Error("Invalid SHA-256 signing certificate fingerprint.");
}

function toStatements(configuration: unknown): AndroidAssetLinkStatement[] {
  if (!isRecord(configuration) || !Array.isArray(configuration.apps)) {
    throw new Error("Android association configuration requires an apps array.");
  }

  const packages = new Map<string, Set<string>>();
  for (const app of configuration.apps) {
    if (!isRecord(app)) throw new Error("Invalid Android association.");
    const packageName = typeof app.package_name === "string" ? app.package_name.trim() : "";
    const fingerprints = app.sha256_cert_fingerprints;
    if (!ANDROID_PACKAGE.test(packageName) || !Array.isArray(fingerprints) || fingerprints.length === 0) {
      throw new Error("Android association requires a package name and signing certificate fingerprints.");
    }
    const certificates = packages.get(packageName) ?? new Set<string>();
    for (const fingerprint of fingerprints) certificates.add(normalizeFingerprint(fingerprint));
    packages.set(packageName, certificates);
  }

  return Array.from(packages, ([packageName, fingerprints]) => ({
    relation: [APP_LINK_RELATION],
    target: {
      namespace: "android_app",
      package_name: packageName,
      sha256_cert_fingerprints: [...fingerprints],
    },
  }));
}

export async function serveAndroidAssetLinks(
  request: Request,
  loadConfiguration: (hostname: string) => Promise<{ contentJson: unknown } | null>,
): Promise<Response> {
  try {
    // Next's standalone request URL can contain the server's local hostname.
    // Use the request authority for public associations, independent of proxy hints.
    const authority = request.headers.get("host");
    const url = new URL(request.url);
    if (authority && !HOST_AUTHORITY.test(authority)) {
      return Response.json([], { status: 400, headers: RESPONSE_HEADERS });
    }
    const hostname = authority ? new URL(`https://${authority}`).hostname : url.hostname;
    const configuration = await loadConfiguration(hostname);
    const statements = configuration ? toStatements(configuration.contentJson) : [];
    return Response.json(statements, { headers: RESPONSE_HEADERS });
  } catch {
    return Response.json([], { status: 503, headers: RESPONSE_HEADERS });
  }
}
