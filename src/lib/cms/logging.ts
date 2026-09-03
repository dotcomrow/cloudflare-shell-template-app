type LogLevel = "debug" | "info" | "warn" | "error";
type LogChannel = "client" | "server";

const LOG_LEVEL_RANK: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

const MAX_SANITIZE_DEPTH = 5;
const MAX_STRING_LENGTH = 280;
const MAX_ARRAY_ITEMS = 30;
const MAX_OBJECT_KEYS = 60;
const DEBUG_FLAG_KEY = "suncoast.debug.logs";

const SENSITIVE_KEY_PATTERN =
  /(access.?token|id.?token|refresh.?token|authorization|bearer|client.?secret|password|secret|set-cookie|cookie|jwt)/i;

const DEFAULT_CLIENT_MIN_LEVEL: LogLevel = "debug";
const DEFAULT_CLIENT_RUM_MIN_LEVEL: LogLevel = "warn";
const DEFAULT_CLIENT_SERVER_MIN_LEVEL: LogLevel = "warn";
const DEFAULT_CLIENT_SERVER_ENDPOINT = "/api/log/events";
const DEFAULT_CLIENT_RUM_EVENT_NAME = "suncoast.shell.log";
const DEFAULT_CLIENT_RUM_METHOD_PATH = "";
const DEFAULT_CLIENT_SERVER_SAMPLE_RATE = 1;
const DEFAULT_CLIENT_SERVER_BATCH_SIZE = 20;
const DEFAULT_CLIENT_SERVER_FLUSH_INTERVAL_MS = 1500;
const DEFAULT_CLIENT_SERVER_MAX_QUEUE = 200;
const UNKNOWN_BUILD_STAMP = "unknown";

type TokenSummary = {
  present: boolean;
  length: number;
  fingerprint: string | null;
  expIso: string | null;
  audCount: number;
  roleCount: number;
  roles: string[];
  hasHasuraClaims: boolean;
};

type LogDetails = Record<string, unknown> | undefined;

type ClientRumTransportConfig = {
  enabled: boolean;
  minLevel: LogLevel;
  eventName: string;
  methodPath: string;
};

type ClientServerTransportConfig = {
  enabled: boolean;
  minLevel: LogLevel;
  endpoint: string;
  sampleRate: number;
  batchSize: number;
  flushIntervalMs: number;
  maxQueue: number;
};

type ClientTransportConfig = {
  minLevel: LogLevel;
  rum: ClientRumTransportConfig;
  server: ClientServerTransportConfig;
};

type ClientLogEnvelope = {
  timestamp: string;
  channel: "client";
  level: LogLevel;
  scope: string;
  event: string;
  details?: Record<string, unknown>;
  context?: Record<string, unknown>;
};

type LoggerConfigRecord = Record<string, unknown>;

export type ClientLoggerConfigInput = {
  minLevel?: unknown;
  rum?: Record<string, unknown>;
  server?: Record<string, unknown>;
};

type WindowWithSuncoastLogger = Window & {
  __SUNCOAST_LOGGER_CONFIG__?: ClientLoggerConfigInput;
  openobserveRum?: unknown;
  openobserve?: unknown;
  OpenObserve?: unknown;
  O2Rum?: unknown;
  OO_RUM?: unknown;
};

let clientConfigOverride: ClientLoggerConfigInput | null = null;
let cachedClientTransportConfig: ClientTransportConfig | null = null;
let clientServerQueue: ClientLogEnvelope[] = [];
let clientServerFlushTimer: number | null = null;
let clientServerFlushInFlight = false;
let cachedClientBuildStamp: string | null = null;
let cachedServerBuildStamp: string | null = null;
let hasLoggedBuildStampClient = false;
let hasLoggedBuildStampServer = false;

function asNonEmptyString(value: unknown): string {
  if (typeof value !== "string") {
    return "";
  }
  return value.trim();
}

function asRecord(value: unknown): LoggerConfigRecord {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return {};
  }
  return value as LoggerConfigRecord;
}

function parseBooleanFlag(value: unknown, fallback = false): boolean {
  if (typeof value === "boolean") {
    return value;
  }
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

function parseNumberInRange(
  value: unknown,
  fallback: number,
  min: number,
  max: number,
): number {
  const parsed =
    typeof value === "number"
      ? value
      : typeof value === "string"
        ? Number(value)
        : NaN;
  if (!Number.isFinite(parsed)) {
    return fallback;
  }
  return Math.max(min, Math.min(max, parsed));
}

function parseLogLevel(value: unknown, fallback: LogLevel): LogLevel {
  if (typeof value !== "string") {
    return fallback;
  }
  const normalized = value.trim().toLowerCase();
  if (
    normalized === "debug" ||
    normalized === "info" ||
    normalized === "warn" ||
    normalized === "error"
  ) {
    return normalized;
  }
  return fallback;
}

function levelAtLeast(level: LogLevel, threshold: LogLevel): boolean {
  return LOG_LEVEL_RANK[level] >= LOG_LEVEL_RANK[threshold];
}

function mergeClientConfigInputs(
  ...configs: Array<ClientLoggerConfigInput | null | undefined>
): ClientLoggerConfigInput {
  const merged: ClientLoggerConfigInput = {};
  for (const config of configs) {
    if (!config) {
      continue;
    }
    if (config.minLevel !== undefined) {
      merged.minLevel = config.minLevel;
    }
    if (config.rum && typeof config.rum === "object" && !Array.isArray(config.rum)) {
      merged.rum = {
        ...(merged.rum ?? {}),
        ...config.rum,
      };
    }
    if (config.server && typeof config.server === "object" && !Array.isArray(config.server)) {
      merged.server = {
        ...(merged.server ?? {}),
        ...config.server,
      };
    }
  }
  return merged;
}

function readClientConfigFromDom(): ClientLoggerConfigInput {
  if (typeof document === "undefined") {
    return {};
  }
  const root = document.getElementById("cms-root");
  const dataset = root?.dataset;
  if (!dataset) {
    return {};
  }

  const result: ClientLoggerConfigInput = {};
  if (dataset.logClientMinLevel) {
    result.minLevel = dataset.logClientMinLevel;
  }

  const rum: Record<string, unknown> = {};
  if (dataset.logRumEnabled) {
    rum.enabled = dataset.logRumEnabled;
  }
  if (dataset.logRumMinLevel) {
    rum.minLevel = dataset.logRumMinLevel;
  }
  if (dataset.logRumEventName) {
    rum.eventName = dataset.logRumEventName;
  }
  if (dataset.logRumEventMethodPath) {
    rum.methodPath = dataset.logRumEventMethodPath;
  }
  if (Object.keys(rum).length > 0) {
    result.rum = rum;
  }

  const server: Record<string, unknown> = {};
  if (dataset.logServerEnabled) {
    server.enabled = dataset.logServerEnabled;
  }
  if (dataset.logServerMinLevel) {
    server.minLevel = dataset.logServerMinLevel;
  }
  if (dataset.logServerEndpoint) {
    server.endpoint = dataset.logServerEndpoint;
  }
  if (dataset.logServerSampleRate) {
    server.sampleRate = dataset.logServerSampleRate;
  }
  if (dataset.logServerBatchSize) {
    server.batchSize = dataset.logServerBatchSize;
  }
  if (dataset.logServerFlushMs) {
    server.flushIntervalMs = dataset.logServerFlushMs;
  }
  if (dataset.logServerMaxQueue) {
    server.maxQueue = dataset.logServerMaxQueue;
  }
  if (Object.keys(server).length > 0) {
    result.server = server;
  }

  return result;
}

function readClientConfigFromWindowGlobal(): ClientLoggerConfigInput {
  if (typeof window === "undefined") {
    return {};
  }
  const windowWithConfig = window as WindowWithSuncoastLogger;
  const source = windowWithConfig.__SUNCOAST_LOGGER_CONFIG__;
  if (!source || typeof source !== "object" || Array.isArray(source)) {
    return {};
  }

  const root = asRecord(source);
  const rum = asRecord(root.rum);
  const server = asRecord(root.server);

  const config: ClientLoggerConfigInput = {};
  if (root.minLevel !== undefined) {
    config.minLevel = root.minLevel;
  }
  if (Object.keys(rum).length > 0) {
    config.rum = rum;
  }
  if (Object.keys(server).length > 0) {
    config.server = server;
  }
  return config;
}

function normalizeClientConfig(input: ClientLoggerConfigInput): ClientTransportConfig {
  const root = asRecord(input);
  const rum = asRecord(root.rum);
  const server = asRecord(root.server);

  return {
    minLevel: parseLogLevel(root.minLevel, DEFAULT_CLIENT_MIN_LEVEL),
    rum: {
      enabled: parseBooleanFlag(rum.enabled, false),
      minLevel: parseLogLevel(rum.minLevel, DEFAULT_CLIENT_RUM_MIN_LEVEL),
      eventName: asNonEmptyString(rum.eventName) || DEFAULT_CLIENT_RUM_EVENT_NAME,
      methodPath: asNonEmptyString(rum.methodPath) || DEFAULT_CLIENT_RUM_METHOD_PATH,
    },
    server: {
      enabled: parseBooleanFlag(server.enabled, false),
      minLevel: parseLogLevel(server.minLevel, DEFAULT_CLIENT_SERVER_MIN_LEVEL),
      endpoint: asNonEmptyString(server.endpoint) || DEFAULT_CLIENT_SERVER_ENDPOINT,
      sampleRate: parseNumberInRange(
        server.sampleRate,
        DEFAULT_CLIENT_SERVER_SAMPLE_RATE,
        0,
        1,
      ),
      batchSize: Math.floor(
        parseNumberInRange(server.batchSize, DEFAULT_CLIENT_SERVER_BATCH_SIZE, 1, 100),
      ),
      flushIntervalMs: Math.floor(
        parseNumberInRange(
          server.flushIntervalMs,
          DEFAULT_CLIENT_SERVER_FLUSH_INTERVAL_MS,
          200,
          60000,
        ),
      ),
      maxQueue: Math.floor(
        parseNumberInRange(server.maxQueue, DEFAULT_CLIENT_SERVER_MAX_QUEUE, 20, 2000),
      ),
    },
  };
}

function resolveClientTransportConfig(): ClientTransportConfig {
  if (cachedClientTransportConfig) {
    return cachedClientTransportConfig;
  }
  const config = normalizeClientConfig(
    mergeClientConfigInputs(
      readClientConfigFromDom(),
      readClientConfigFromWindowGlobal(),
      clientConfigOverride,
    ),
  );
  cachedClientTransportConfig = config;
  return config;
}

function scheduleClientServerFlush(config: ClientServerTransportConfig): void {
  if (typeof window === "undefined") {
    return;
  }
  if (clientServerFlushTimer !== null) {
    return;
  }
  clientServerFlushTimer = window.setTimeout(() => {
    clientServerFlushTimer = null;
    void flushClientServerQueue(config);
  }, config.flushIntervalMs);
}

async function flushClientServerQueue(config: ClientServerTransportConfig): Promise<void> {
  if (typeof window === "undefined") {
    return;
  }
  if (clientServerFlushInFlight) {
    return;
  }
  if (clientServerQueue.length === 0) {
    return;
  }

  clientServerFlushInFlight = true;
  const batch = clientServerQueue.splice(0, config.batchSize);
  try {
    const response = await fetch(config.endpoint, {
      method: "POST",
      headers: {
        "content-type": "application/json",
      },
      credentials: "same-origin",
      keepalive: true,
      body: JSON.stringify({
        source: "suncoast-shell",
        sentAt: new Date().toISOString(),
        events: batch,
      }),
    });
    if (!response.ok) {
      // Preserve queue on transport failures so logs are not silently dropped.
      clientServerQueue = [...batch, ...clientServerQueue].slice(0, config.maxQueue);
    }
  } catch {
    clientServerQueue = [...batch, ...clientServerQueue].slice(0, config.maxQueue);
  } finally {
    clientServerFlushInFlight = false;
    if (clientServerQueue.length > 0) {
      scheduleClientServerFlush(config);
    }
  }
}

function readClientLogContext(): Record<string, unknown> | undefined {
  if (typeof window === "undefined") {
    return undefined;
  }
  const root = typeof document !== "undefined"
    ? document.getElementById("cms-root")
    : null;
  const siteTag = asNonEmptyString(root?.dataset.siteTag);
  const shellBuildStamp = asNonEmptyString(root?.dataset.shellBuildStamp);
  const shellBuildVersion = asNonEmptyString(root?.dataset.shellBuildVersion);
  const shellBuildCommit = asNonEmptyString(root?.dataset.shellBuildCommit);
  const shellBuildTimestamp = asNonEmptyString(root?.dataset.shellBuildTimestamp);
  const releaseChannel = asNonEmptyString(root?.dataset.releaseChannel);
  const cacheState = asNonEmptyString(root?.dataset.cacheState);
  const source = asNonEmptyString(root?.dataset.source);
  const result: Record<string, unknown> = {
    path: window.location.pathname,
    hasQuery: window.location.search.length > 0,
    origin: window.location.origin,
  };
  if (siteTag) {
    result.siteTag = siteTag;
  }
  if (source) {
    result.contentSource = source;
  }
  if (releaseChannel) {
    result.releaseChannel = releaseChannel;
  }
  if (cacheState) {
    result.contentCacheState = cacheState;
  }
  if (shellBuildStamp) {
    result.shellBuildStamp = shellBuildStamp;
  }
  if (shellBuildVersion) {
    result.shellBuildVersion = shellBuildVersion;
  }
  if (shellBuildCommit) {
    result.shellBuildCommit = shellBuildCommit;
  }
  if (shellBuildTimestamp) {
    result.shellBuildTimestamp = shellBuildTimestamp;
  }
  return result;
}

function resolveServerBuildStamp(): string {
  if (cachedServerBuildStamp) {
    return cachedServerBuildStamp;
  }

  const version = asNonEmptyString(
    (typeof process !== "undefined"
      ? process.env.APP_BUILD_VERSION
        ?? process.env.npm_package_version
      : undefined) as string | undefined,
  );
  const commit = asNonEmptyString(
    (typeof process !== "undefined"
      ? process.env.APP_BUILD_COMMIT
        ?? process.env.GITHUB_SHA
        ?? process.env.VERCEL_GIT_COMMIT_SHA
        ?? process.env.CF_PAGES_COMMIT_SHA
      : undefined) as string | undefined,
  );
  const timestamp = asNonEmptyString(
    (typeof process !== "undefined"
      ? process.env.APP_BUILD_TIMESTAMP
        ?? process.env.BUILD_TIMESTAMP
      : undefined) as string | undefined,
  );

  if (!version && !commit && !timestamp) {
    cachedServerBuildStamp = UNKNOWN_BUILD_STAMP;
    return cachedServerBuildStamp;
  }

  const commitPart = commit ? `+${commit.slice(0, 7)}` : "";
  const timePart = timestamp ? `@${timestamp}` : "";
  cachedServerBuildStamp = `${version || "unknown"}${commitPart}${timePart}`;
  return cachedServerBuildStamp;
}

function resolveClientBuildStamp(): string {
  if (cachedClientBuildStamp && cachedClientBuildStamp !== UNKNOWN_BUILD_STAMP) {
    return cachedClientBuildStamp;
  }

  if (typeof document !== "undefined") {
    const root = document.getElementById("cms-root");
    const fromDataset = asNonEmptyString(root?.dataset.shellBuildStamp);
    if (fromDataset) {
      cachedClientBuildStamp = fromDataset;
      return cachedClientBuildStamp;
    }
  }

  const fromEnv = asNonEmptyString(
    (typeof process !== "undefined"
      ? process.env.NEXT_PUBLIC_APP_BUILD_STAMP
        ?? process.env.NEXT_PUBLIC_SUNCOAST_BUILD_STAMP
      : undefined) as string | undefined,
  );
  if (fromEnv) {
    cachedClientBuildStamp = fromEnv;
    return cachedClientBuildStamp;
  }

  cachedClientBuildStamp = UNKNOWN_BUILD_STAMP;
  return cachedClientBuildStamp;
}

function resolveBuildStamp(channel: LogChannel): string {
  return channel === "client" ? resolveClientBuildStamp() : resolveServerBuildStamp();
}

function ensureBuildStampLogged(channel: LogChannel): void {
  const alreadyLogged = channel === "client" ? hasLoggedBuildStampClient : hasLoggedBuildStampServer;
  if (alreadyLogged) {
    return;
  }

  const buildStamp = resolveBuildStamp(channel);
  console.info(`[suncoast-shell][${channel}] build_stamp`, { buildStamp });

  if (channel === "client") {
    hasLoggedBuildStampClient = true;
    return;
  }
  hasLoggedBuildStampServer = true;
}

function resolvePath(root: unknown, path: string): unknown {
  const normalized = asNonEmptyString(path);
  if (!normalized) {
    return undefined;
  }
  const segments = normalized.split(".");
  let cursor: unknown = root;
  for (const segment of segments) {
    if (!segment) {
      return undefined;
    }
    const objectCursor = asRecord(cursor);
    cursor = objectCursor[segment];
  }
  return cursor;
}

function resolveRumEmitter(config: ClientRumTransportConfig): unknown {
  if (typeof window === "undefined") {
    return undefined;
  }
  const root = window as unknown as WindowWithSuncoastLogger;

  if (config.methodPath) {
    return resolvePath(root, config.methodPath);
  }

  const candidates = [
    "openobserveRum.addAction",
    "openobserveRum.addEvent",
    "openobserveRum.track",
    "openobserve.addEvent",
    "openobserve.track",
    "OpenObserve.addAction",
    "OpenObserve.addEvent",
    "OpenObserve.track",
    "O2Rum.addAction",
    "O2Rum.addEvent",
    "O2Rum.track",
    "OO_RUM.addAction",
    "OO_RUM.addEvent",
    "OO_RUM.track",
  ];
  for (const candidate of candidates) {
    const match = resolvePath(root, candidate);
    if (typeof match === "function") {
      return match;
    }
  }
  return undefined;
}

function emitClientRumEvent(
  config: ClientRumTransportConfig,
  envelope: ClientLogEnvelope,
): void {
  if (!config.enabled) {
    return;
  }
  if (!levelAtLeast(envelope.level, config.minLevel)) {
    return;
  }

  const emitter = resolveRumEmitter(config);
  if (typeof emitter !== "function") {
    return;
  }

  const payload = {
    name: config.eventName,
    category: "suncoast-shell",
    level: envelope.level,
    scope: envelope.scope,
    event: envelope.event,
    timestamp: envelope.timestamp,
    context: envelope.context ?? {},
    details: envelope.details ?? {},
  };

  try {
    (emitter as (eventName: string, data: Record<string, unknown>) => void)(
      config.eventName,
      payload,
    );
    return;
  } catch {
    // fall through to alternate signature.
  }
  try {
    (emitter as (data: Record<string, unknown>) => void)(payload);
  } catch {
    // ignore RUM emitter failures to avoid impacting app behavior.
  }
}

function emitClientServerEvent(
  config: ClientServerTransportConfig,
  envelope: ClientLogEnvelope,
): void {
  if (!config.enabled) {
    return;
  }
  if (!levelAtLeast(envelope.level, config.minLevel)) {
    return;
  }
  if (config.sampleRate < 1 && Math.random() > config.sampleRate) {
    return;
  }

  clientServerQueue.push(envelope);
  if (clientServerQueue.length > config.maxQueue) {
    clientServerQueue = clientServerQueue.slice(clientServerQueue.length - config.maxQueue);
  }

  if (envelope.level === "error" || clientServerQueue.length >= config.batchSize) {
    void flushClientServerQueue(config);
    return;
  }
  scheduleClientServerFlush(config);
}

function hashFnv1a(value: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return `fnv1a:${(hash >>> 0).toString(16).padStart(8, "0")}`;
}

function decodeBase64Url(value: string): string {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const padding = (4 - (normalized.length % 4)) % 4;
  const source = `${normalized}${"=".repeat(padding)}`;

  if (typeof atob === "function") {
    return atob(source);
  }

  const globalWithBuffer = globalThis as typeof globalThis & {
    Buffer?: {
      from(input: string, encoding: string): { toString(encoding: string): string };
    };
  };
  if (globalWithBuffer.Buffer) {
    return globalWithBuffer.Buffer.from(source, "base64").toString("utf-8");
  }

  return "";
}

function parseJwtPayload(token: string): Record<string, unknown> {
  try {
    const parts = token.split(".");
    if (parts.length !== 3) {
      return {};
    }
    const payloadPart = parts[1];
    if (!payloadPart) {
      return {};
    }
    const decoded = decodeBase64Url(payloadPart);
    if (!decoded) {
      return {};
    }
    const parsed = JSON.parse(decoded);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {};
    }
    return parsed as Record<string, unknown>;
  } catch {
    return {};
  }
}

function readTokenExpIso(payload: Record<string, unknown>): string | null {
  const expRaw = payload.exp;
  const expSeconds =
    typeof expRaw === "number"
      ? expRaw
      : typeof expRaw === "string"
        ? Number(expRaw)
        : NaN;
  if (!Number.isFinite(expSeconds) || expSeconds <= 0) {
    return null;
  }
  return new Date(expSeconds * 1000).toISOString();
}

function collectRoleNames(payload: Record<string, unknown>): string[] {
  const roles = new Set<string>();
  const addRoleEntries = (value: unknown) => {
    if (!Array.isArray(value)) {
      return;
    }
    for (const entry of value) {
      const normalized = asNonEmptyString(entry);
      if (!normalized) {
        continue;
      }
      roles.add(normalized.toLowerCase());
    }
  };

  addRoleEntries(payload.roles);
  const realmAccess = payload.realm_access;
  if (realmAccess && typeof realmAccess === "object" && !Array.isArray(realmAccess)) {
    addRoleEntries((realmAccess as Record<string, unknown>).roles);
  }
  const resourceAccess = payload.resource_access;
  if (resourceAccess && typeof resourceAccess === "object" && !Array.isArray(resourceAccess)) {
    for (const entry of Object.values(resourceAccess as Record<string, unknown>)) {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
        continue;
      }
      addRoleEntries((entry as Record<string, unknown>).roles);
    }
  }
  return Array.from(roles).sort((left, right) => left.localeCompare(right));
}

export function summarizeTokenForLog(tokenValue: unknown): TokenSummary {
  const token = asNonEmptyString(tokenValue);
  if (!token) {
    return {
      present: false,
      length: 0,
      fingerprint: null,
      expIso: null,
      audCount: 0,
      roleCount: 0,
      roles: [],
      hasHasuraClaims: false,
    };
  }

  const payload = parseJwtPayload(token);
  const audValue = payload.aud;
  const audCount =
    typeof audValue === "string"
      ? (audValue.trim() ? 1 : 0)
      : Array.isArray(audValue)
        ? audValue.length
        : 0;
  const hasHasuraClaims = Boolean(
    payload["https://hasura.io/jwt/claims"] &&
      typeof payload["https://hasura.io/jwt/claims"] === "object",
  );
  const roleNames = collectRoleNames(payload);

  return {
    present: true,
    length: token.length,
    fingerprint: hashFnv1a(token),
    expIso: readTokenExpIso(payload),
    audCount,
    roleCount: roleNames.length,
    roles: roleNames,
    hasHasuraClaims,
  };
}

export function summarizeUrlForLog(value: unknown): Record<string, unknown> {
  const source = asNonEmptyString(value);
  if (!source) {
    return { present: false };
  }

  try {
    const parsed = new URL(source);
    return {
      present: true,
      origin: parsed.origin,
      hostname: parsed.hostname,
      path: parsed.pathname || "/",
      hasQuery: parsed.search.length > 0,
    };
  } catch {
    return {
      present: true,
      raw: source.slice(0, MAX_STRING_LENGTH),
    };
  }
}

export function summarizeAuthStateForLog(
  state: Record<string, unknown> | null | undefined,
): Record<string, unknown> {
  const source = state ?? {};
  const expiresAtRaw = source.expiresAt;
  const expiresAt =
    typeof expiresAtRaw === "number" && Number.isFinite(expiresAtRaw) && expiresAtRaw > 0
      ? new Date(expiresAtRaw).toISOString()
      : null;
  const profileValue = source.profile;
  const profileKeys =
    profileValue && typeof profileValue === "object" && !Array.isArray(profileValue)
      ? Object.keys(profileValue as Record<string, unknown>).length
      : 0;

  return {
    status: source.status,
    isAuthenticated: source.isAuthenticated,
    expiresAt,
    accessToken: summarizeTokenForLog(source.accessToken),
    idToken: summarizeTokenForLog(source.idToken),
    refreshToken: summarizeTokenForLog(source.refreshToken),
    profileKeyCount: profileKeys,
  };
}

export function summarizeAuthConfigForLog(
  config: Record<string, unknown> | null | undefined,
): Record<string, unknown> {
  const source = config ?? {};
  return {
    enabled: source.enabled,
    clientId: asNonEmptyString(source.clientId),
    scope: asNonEmptyString(source.scope),
    hasAudience: Boolean(asNonEmptyString(source.audience)),
    gatewayUrl: summarizeUrlForLog(source.gatewayUrl),
    gatewayStartPath: asNonEmptyString(source.gatewayStartPath),
    gatewayExchangePath: asNonEmptyString(source.gatewayExchangePath),
    authorizationUrl: summarizeUrlForLog(source.authorizationUrl),
    tokenUrl: summarizeUrlForLog(source.tokenUrl),
    userInfoUrl: summarizeUrlForLog(source.userInfoUrl),
    logoutUrl: summarizeUrlForLog(source.logoutUrl),
    redirectUri: summarizeUrlForLog(source.redirectUri),
    postLogoutRedirectUri: summarizeUrlForLog(source.postLogoutRedirectUri),
  };
}

function summarizeSensitiveValue(value: unknown): Record<string, unknown> {
  const normalized = asNonEmptyString(value);
  if (!normalized) {
    return { redacted: true, present: false };
  }
  return {
    redacted: true,
    present: true,
    length: normalized.length,
    fingerprint: hashFnv1a(normalized),
  };
}

function sanitizeString(value: string): string {
  if (value.length <= MAX_STRING_LENGTH) {
    return value;
  }
  return `${value.slice(0, MAX_STRING_LENGTH)}...[truncated:${value.length}]`;
}

function sanitizeValue(
  value: unknown,
  depth: number,
  seen: WeakSet<object>,
  keyHint?: string,
): unknown {
  if (keyHint && SENSITIVE_KEY_PATTERN.test(keyHint)) {
    return summarizeSensitiveValue(value);
  }

  if (value === null || value === undefined) {
    return value;
  }

  if (
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean"
  ) {
    return typeof value === "string" ? sanitizeString(value) : value;
  }

  if (depth >= MAX_SANITIZE_DEPTH) {
    return "[truncated-depth]";
  }

  if (Array.isArray(value)) {
    return value
      .slice(0, MAX_ARRAY_ITEMS)
      .map((entry) => sanitizeValue(entry, depth + 1, seen));
  }

  if (typeof value === "object") {
    if (seen.has(value as object)) {
      return "[circular]";
    }
    seen.add(value as object);

    const result: Record<string, unknown> = {};
    const entries = Object.entries(value as Record<string, unknown>).slice(0, MAX_OBJECT_KEYS);
    for (const [key, entryValue] of entries) {
      result[key] = sanitizeValue(entryValue, depth + 1, seen, key);
    }
    return result;
  }

  return String(value);
}

function sanitizeDetails(details: LogDetails): Record<string, unknown> | undefined {
  if (!details) {
    return undefined;
  }
  return sanitizeValue(details, 0, new WeakSet<object>()) as Record<string, unknown>;
}

function readDebugFlagFromStorage(): boolean {
  if (typeof window === "undefined") {
    return false;
  }
  try {
    const value = asNonEmptyString(window.localStorage.getItem(DEBUG_FLAG_KEY)).toLowerCase();
    return ["1", "true", "yes", "on"].includes(value);
  } catch {
    return false;
  }
}

function readDebugFlagFromEnv(): boolean {
  const value = asNonEmptyString(
    (typeof process !== "undefined"
      ? process.env.NEXT_PUBLIC_SUNCOAST_DEBUG_LOGS ?? process.env.SUNCOAST_DEBUG_LOGS
      : undefined) as string | undefined,
  ).toLowerCase();
  return ["1", "true", "yes", "on"].includes(value);
}

function isDebugEnabled(): boolean {
  if (readDebugFlagFromEnv()) {
    return true;
  }
  return readDebugFlagFromStorage();
}

function emitConsole(
  channel: LogChannel,
  scope: string,
  level: LogLevel,
  event: string,
  details?: Record<string, unknown>,
): void {
  ensureBuildStampLogged(channel);
  const method =
    level === "error"
      ? console.error
      : level === "warn"
        ? console.warn
        : level === "info"
          ? console.info
          : console.debug;
  const prefix = `[suncoast-shell][${channel}][${scope}] ${event}`;
  if (details && Object.keys(details).length > 0) {
    method(prefix, details);
    return;
  }
  method(prefix);
}

function emitClientTransports(
  scope: string,
  level: LogLevel,
  event: string,
  details?: Record<string, unknown>,
): void {
  const config = resolveClientTransportConfig();
  const envelope: ClientLogEnvelope = {
    timestamp: new Date().toISOString(),
    channel: "client",
    level,
    scope,
    event,
    ...(details ? { details } : {}),
    context: readClientLogContext(),
  };

  emitClientRumEvent(config.rum, envelope);
  emitClientServerEvent(config.server, envelope);
}

function writeLog(
  channel: LogChannel,
  scope: string,
  level: LogLevel,
  event: string,
  details?: LogDetails,
): void {
  if (level === "debug" && !isDebugEnabled()) {
    return;
  }

  const sanitized = sanitizeDetails(details);
  if (channel === "client") {
    const config = resolveClientTransportConfig();
    if (!levelAtLeast(level, config.minLevel)) {
      return;
    }
    emitConsole(channel, scope, level, event, sanitized);
    emitClientTransports(scope, level, event, sanitized);
    return;
  }

  emitConsole(channel, scope, level, event, sanitized);
}

function buildLogger(channel: LogChannel, scope: string) {
  return {
    debug: (event: string, details?: LogDetails) =>
      writeLog(channel, scope, "debug", event, details),
    info: (event: string, details?: LogDetails) =>
      writeLog(channel, scope, "info", event, details),
    warn: (event: string, details?: LogDetails) =>
      writeLog(channel, scope, "warn", event, details),
    error: (event: string, details?: LogDetails) =>
      writeLog(channel, scope, "error", event, details),
  };
}

export function configureClientLogger(config: ClientLoggerConfigInput): void {
  clientConfigOverride = config;
  cachedClientTransportConfig = null;
}

export function createClientLogger(scope: string) {
  return buildLogger("client", scope);
}

export function createServerLogger(scope: string) {
  return buildLogger("server", scope);
}
