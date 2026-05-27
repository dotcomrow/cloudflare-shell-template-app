type LogLevel = "debug" | "info" | "warn" | "error";

export type BrowserClientLogEvent = {
  timestamp: string;
  channel?: string;
  level: LogLevel;
  scope: string;
  event: string;
  details?: Record<string, unknown>;
  context?: Record<string, unknown>;
};

type GcpServiceAccount = {
  client_email: string;
  private_key: string;
  token_uri?: string;
  project_id?: string;
};

type GcpForwardResult =
  | { sent: true; count: number }
  | { sent: false; reason: string; error?: string };

const GOOGLE_OAUTH_TOKEN_URL = "https://oauth2.googleapis.com/token";
const GOOGLE_LOGGING_WRITE_URL = "https://logging.googleapis.com/v2/entries:write";
const GOOGLE_LOGGING_SCOPE = "https://www.googleapis.com/auth/logging.write";
const ACCESS_TOKEN_EARLY_REFRESH_MS = 60000;
const MAX_ERROR_TEXT_LENGTH = 240;

let cachedAccessToken:
  | { accessToken: string; expiresAtMs: number }
  | null = null;
let pendingAccessTokenPromise: Promise<string> | null = null;

function asNonEmptyString(value: unknown): string {
  if (typeof value !== "string") {
    return "";
  }
  return value.trim();
}

function asRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return {};
  }
  return value as Record<string, unknown>;
}

function parseBoolean(value: string | undefined, fallback: boolean): boolean {
  if (typeof value !== "string") {
    return fallback;
  }
  const normalized = value.trim().toLowerCase();
  if (["1", "true", "yes", "on"].includes(normalized)) {
    return true;
  }
  if (["0", "false", "no", "off"].includes(normalized)) {
    return false;
  }
  return fallback;
}

function parsePositiveNumber(value: unknown, fallback: number): number {
  const parsed =
    typeof value === "number"
      ? value
      : typeof value === "string"
        ? Number(value)
        : NaN;
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return fallback;
  }
  return parsed;
}

function truncateText(value: string, maxLength = MAX_ERROR_TEXT_LENGTH): string {
  if (value.length <= maxLength) {
    return value;
  }
  return `${value.slice(0, maxLength)}...[truncated:${value.length}]`;
}

function decodeBase64ToBytes(input: string): Uint8Array {
  if (typeof atob === "function") {
    const binary = atob(input);
    const output = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) {
      output[index] = binary.charCodeAt(index);
    }
    return output;
  }

  const globalWithBuffer = globalThis as typeof globalThis & {
    Buffer?: {
      from(inputValue: string, encoding: string): { [index: number]: number; length: number };
    };
  };
  if (globalWithBuffer.Buffer) {
    const buffer = globalWithBuffer.Buffer.from(input, "base64");
    const output = new Uint8Array(buffer.length);
    for (let index = 0; index < buffer.length; index += 1) {
      output[index] = buffer[index] ?? 0;
    }
    return output;
  }

  return new Uint8Array(0);
}

function base64UrlEncodeBytes(bytes: Uint8Array): string {
  let base64 = "";
  if (typeof btoa === "function") {
    let binary = "";
    for (let index = 0; index < bytes.length; index += 1) {
      binary += String.fromCharCode(bytes[index] ?? 0);
    }
    base64 = btoa(binary);
  } else {
    const globalWithBuffer = globalThis as typeof globalThis & {
      Buffer?: {
        from(
          input:
            | Uint8Array
            | ArrayBuffer
            | string,
          encoding?: string,
        ): { toString(encoding: string): string };
      };
    };
    if (globalWithBuffer.Buffer) {
      base64 = globalWithBuffer.Buffer.from(bytes).toString("base64");
    }
  }
  return base64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function base64UrlEncodeJson(value: Record<string, unknown>): string {
  const json = JSON.stringify(value);
  const bytes = new TextEncoder().encode(json);
  return base64UrlEncodeBytes(bytes);
}

function parseServiceAccount(raw: string | undefined): GcpServiceAccount | null {
  const value = asNonEmptyString(raw);
  if (!value) {
    return null;
  }
  try {
    const parsed = JSON.parse(value);
    const record = asRecord(parsed);
    const clientEmail = asNonEmptyString(record.client_email);
    const privateKey = asNonEmptyString(record.private_key);
    if (!clientEmail || !privateKey) {
      return null;
    }
    return {
      client_email: clientEmail,
      private_key: privateKey,
      token_uri: asNonEmptyString(record.token_uri) || undefined,
      project_id: asNonEmptyString(record.project_id) || undefined,
    };
  } catch {
    return null;
  }
}

function resolveProjectId(credentials: GcpServiceAccount): string {
  return (
    asNonEmptyString(process.env.GCP_LOGGING_PROJECT_ID) ||
    asNonEmptyString(credentials.project_id)
  );
}

async function signJwt(privateKeyPem: string, signingInput: string): Promise<string> {
  const normalizedPem = privateKeyPem
    .replace(/-----BEGIN PRIVATE KEY-----/g, "")
    .replace(/-----END PRIVATE KEY-----/g, "")
    .replace(/\s+/g, "");

  const privateKeyBytes = decodeBase64ToBytes(normalizedPem);
  if (privateKeyBytes.length === 0) {
    throw new Error("Unable to decode service account private key.");
  }
  const privateKeyBuffer = new Uint8Array(privateKeyBytes.byteLength);
  privateKeyBuffer.set(privateKeyBytes);
  const signingBytes = new TextEncoder().encode(signingInput);
  const signingBuffer = new Uint8Array(signingBytes.byteLength);
  signingBuffer.set(signingBytes);

  const key = await crypto.subtle.importKey(
    "pkcs8",
    privateKeyBuffer,
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    key,
    signingBuffer,
  );
  return base64UrlEncodeBytes(new Uint8Array(signature));
}

async function createServiceAccountAssertion(credentials: GcpServiceAccount): Promise<string> {
  const tokenUrl = asNonEmptyString(credentials.token_uri) || GOOGLE_OAUTH_TOKEN_URL;
  const nowSeconds = Math.floor(Date.now() / 1000);
  const header = {
    alg: "RS256",
    typ: "JWT",
  };
  const payload = {
    iss: credentials.client_email,
    scope: GOOGLE_LOGGING_SCOPE,
    aud: tokenUrl,
    iat: nowSeconds,
    exp: nowSeconds + 3600,
  };
  const headerPart = base64UrlEncodeJson(header);
  const payloadPart = base64UrlEncodeJson(payload);
  const signingInput = `${headerPart}.${payloadPart}`;
  const signaturePart = await signJwt(credentials.private_key, signingInput);
  return `${signingInput}.${signaturePart}`;
}

async function fetchAccessTokenFromGoogle(credentials: GcpServiceAccount): Promise<{
  accessToken: string;
  expiresAtMs: number;
}> {
  const tokenUrl = asNonEmptyString(credentials.token_uri) || GOOGLE_OAUTH_TOKEN_URL;
  const assertion = await createServiceAccountAssertion(credentials);

  const requestBody = new URLSearchParams();
  requestBody.set("grant_type", "urn:ietf:params:oauth:grant-type:jwt-bearer");
  requestBody.set("assertion", assertion);

  const response = await fetch(tokenUrl, {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
    },
    body: requestBody.toString(),
  });

  if (!response.ok) {
    const text = truncateText(await response.text());
    throw new Error(`token_request_failed (${response.status}): ${text}`);
  }

  const payload = asRecord(await response.json());
  const accessToken = asNonEmptyString(payload.access_token);
  if (!accessToken) {
    throw new Error("token_response_missing_access_token");
  }
  const expiresInSeconds = parsePositiveNumber(payload.expires_in, 3600);
  return {
    accessToken,
    expiresAtMs: Date.now() + expiresInSeconds * 1000,
  };
}

async function getAccessToken(credentials: GcpServiceAccount): Promise<string> {
  if (
    cachedAccessToken &&
    cachedAccessToken.expiresAtMs - ACCESS_TOKEN_EARLY_REFRESH_MS > Date.now()
  ) {
    return cachedAccessToken.accessToken;
  }

  if (pendingAccessTokenPromise) {
    return pendingAccessTokenPromise;
  }

  pendingAccessTokenPromise = (async () => {
    const token = await fetchAccessTokenFromGoogle(credentials);
    cachedAccessToken = token;
    return token.accessToken;
  })();

  try {
    return await pendingAccessTokenPromise;
  } finally {
    pendingAccessTokenPromise = null;
  }
}

function mapSeverity(level: LogLevel): string {
  if (level === "error") {
    return "ERROR";
  }
  if (level === "warn") {
    return "WARNING";
  }
  if (level === "info") {
    return "INFO";
  }
  return "DEBUG";
}

function normalizeTimestamp(value: string): string {
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    return new Date().toISOString();
  }
  return parsed.toISOString();
}

export async function forwardBrowserLogsToGcp(
  events: BrowserClientLogEvent[],
  metadata: {
    source: string;
    requestPath: string;
    userAgent?: string;
    requestId?: string;
  },
): Promise<GcpForwardResult> {
  if (events.length === 0) {
    return { sent: false, reason: "no_events" };
  }

  const enabled = parseBoolean(process.env.APP_LOG_FORWARD_GCP_ENABLED, false);
  if (!enabled) {
    return { sent: false, reason: "disabled" };
  }

  const credentials = parseServiceAccount(process.env.GCP_LOGGING_CREDENTIALS);
  if (!credentials) {
    return { sent: false, reason: "credentials_missing" };
  }
  const projectId = resolveProjectId(credentials);
  if (!projectId) {
    return { sent: false, reason: "project_id_missing" };
  }

  const accessToken = await getAccessToken(credentials);

  const body = {
    logName: `projects/${projectId}/logs/suncoast-shell-client`,
    resource: {
      type: "global",
      labels: {
        project_id: projectId,
      },
    },
    partialSuccess: true,
    entries: events.map((event) => ({
      severity: mapSeverity(event.level),
      timestamp: normalizeTimestamp(event.timestamp),
      labels: {
        source: metadata.source,
        scope: event.scope,
        event: event.event,
      },
      jsonPayload: {
        source: metadata.source,
        requestPath: metadata.requestPath,
        requestId: metadata.requestId ?? "",
        userAgent: metadata.userAgent ?? "",
        channel: event.channel ?? "client",
        level: event.level,
        scope: event.scope,
        event: event.event,
        details: event.details ?? {},
        context: event.context ?? {},
      },
    })),
  };

  const response = await fetch(GOOGLE_LOGGING_WRITE_URL, {
    method: "POST",
    headers: {
      authorization: `Bearer ${accessToken}`,
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
  });

  if (!response.ok) {
    const text = truncateText(await response.text());
    return {
      sent: false,
      reason: "write_failed",
      error: `gcp_logging_write_failed (${response.status}): ${text}`,
    };
  }

  return { sent: true, count: events.length };
}
