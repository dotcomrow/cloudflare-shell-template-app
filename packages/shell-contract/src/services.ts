import type { ContractResult } from "./errors.js";
import type { JsonObject, JsonValue } from "./json.js";

export type Unsubscribe = () => void;

export interface ContractCallOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
  correlationId?: string;
}

export type AuthenticationStatus = "unknown" | "anonymous" | "authenticated" | "expired";

/** Deliberately contains identity and authorization facts, never bearer or refresh tokens. */
export interface AuthSnapshot {
  status: AuthenticationStatus;
  subject?: string;
  profile?: JsonObject;
  roles: string[];
  permissions: string[];
  expiresAt?: string;
  sessionId?: string;
}

export interface AuthorizationRequest {
  action: string;
  resource?: string;
  attributes?: JsonObject;
}

export interface AuthorizationDecision {
  allowed: boolean;
  reason?: string;
  obligations?: JsonObject;
}

export interface AuthService {
  getSnapshot(): AuthSnapshot;
  subscribe(listener: (snapshot: AuthSnapshot) => void): Unsubscribe;
  authorize(request: AuthorizationRequest): Promise<ContractResult<AuthorizationDecision>>;
  requestSignIn(options?: { returnTo?: string; prompt?: "none" | "login" | "consent" }): Promise<ContractResult<void>>;
  requestSignOut(options?: { localOnly?: boolean; returnTo?: string }): Promise<ContractResult<void>>;
}

export type HttpBody = JsonValue | string | ArrayBuffer | Blob | FormData | URLSearchParams;

export interface HttpRequest<TBody extends HttpBody | undefined = HttpBody | undefined>
  extends ContractCallOptions {
  /** Named host-configured target. Modules should not receive credentials for the target. */
  target: string;
  path: string;
  method?: "GET" | "HEAD" | "POST" | "PUT" | "PATCH" | "DELETE";
  headers?: Record<string, string>;
  query?: Record<string, string | number | boolean | null | undefined>;
  body?: TBody;
  audience?: string;
  scopes?: string[];
  idempotencyKey?: string;
  cacheMode?: "default" | "bypass" | "refresh";
}

export interface HttpResponse<T = JsonValue> {
  status: number;
  headers: Record<string, string>;
  data: T;
  fromCache: boolean;
  receivedAt: string;
}

export interface HttpService {
  request<T = JsonValue>(request: HttpRequest): Promise<ContractResult<HttpResponse<T>>>;
}

export interface GraphqlRequest<TVariables extends JsonObject = JsonObject> extends ContractCallOptions {
  target: string;
  document: string;
  operationName?: string;
  variables?: TVariables;
  idempotencyKey?: string;
  cacheMode?: "default" | "bypass" | "refresh";
}

export interface GraphqlResponse<TData extends JsonValue = JsonValue> {
  data?: TData;
  errors?: Array<{ message: string; path?: Array<string | number>; extensions?: JsonObject }>;
  extensions?: JsonObject;
  fromCache: boolean;
}

export interface GraphqlService {
  execute<TData extends JsonValue = JsonValue, TVariables extends JsonObject = JsonObject>(
    request: GraphqlRequest<TVariables>,
  ): Promise<ContractResult<GraphqlResponse<TData>>>;
}

export interface RealtimeSubscription<TPayload extends JsonValue = JsonValue> {
  id: string;
  close(reason?: string): Promise<void> | void;
  getState(): "connecting" | "open" | "reconnecting" | "closed" | "failed";
}

export interface RealtimeService {
  subscribe<TPayload extends JsonValue = JsonValue>(input: {
    target: string;
    transport: "graphql-ws" | "websocket" | "sse";
    document?: string;
    operationName?: string;
    variables?: JsonObject;
    channel?: string;
    onData: (payload: TPayload) => void;
    onError?: (error: { code: string; message: string; retryable: boolean }) => void;
    onStateChange?: (state: RealtimeSubscription<TPayload>["getState"] extends () => infer T ? T : never) => void;
    options?: ContractCallOptions;
  }): Promise<ContractResult<RealtimeSubscription<TPayload>>>;
}

export interface StorageRecord<T extends JsonValue = JsonValue> {
  key: string;
  value: T;
  version: number;
  createdAt: string;
  updatedAt: string;
  expiresAt?: string;
}

export interface StorageWriteOptions extends ContractCallOptions {
  expectedVersion?: number;
  ttlSeconds?: number;
  sensitivity?: "public" | "private" | "sensitive";
}

export interface StorageService {
  /** Storage is automatically scoped by app, module, instance, tenant, and user where available. */
  get<T extends JsonValue = JsonValue>(key: string, options?: ContractCallOptions): Promise<ContractResult<StorageRecord<T> | null>>;
  set<T extends JsonValue = JsonValue>(key: string, value: T, options?: StorageWriteOptions): Promise<ContractResult<StorageRecord<T>>>;
  delete(key: string, options?: StorageWriteOptions): Promise<ContractResult<boolean>>;
  list(prefix?: string, options?: ContractCallOptions): Promise<ContractResult<Array<StorageRecord>>>;
  clear(prefix?: string, options?: ContractCallOptions): Promise<ContractResult<number>>;
  migrate(input: {
    schema: string;
    fromVersion: number;
    toVersion: number;
    migrate: (records: StorageRecord[]) => Promise<StorageRecord[]> | StorageRecord[];
    options?: ContractCallOptions;
  }): Promise<ContractResult<void>>;
}

export type CacheClassification = "public" | "private" | "sensitive";
export type CacheStrategy = "network-only" | "cache-first" | "network-first" | "stale-while-revalidate";

export interface CachePolicy {
  classification: CacheClassification;
  strategy: CacheStrategy;
  maxAgeSeconds?: number;
  staleWhileRevalidateSeconds?: number;
  maxEntries?: number;
  varyBy?: Array<"app" | "site" | "channel" | "locale" | "tenant" | "user">;
  purgeOnSignOut?: boolean;
}

export interface CacheService {
  match<T extends JsonValue = JsonValue>(namespace: string, key: string, options?: ContractCallOptions): Promise<ContractResult<T | null>>;
  put<T extends JsonValue = JsonValue>(namespace: string, key: string, value: T, policy: CachePolicy, options?: ContractCallOptions): Promise<ContractResult<void>>;
  invalidate(namespace: string, selector?: { key?: string; tags?: string[] }, options?: ContractCallOptions): Promise<ContractResult<number>>;
}

export type SyncSafety = "read" | "idempotent-write" | "destructive";
export type ConflictPolicy = "server-wins" | "client-wins" | "manual" | "reject";

interface SyncOperationBase<TPayload extends JsonObject> {
  type: string;
  payload: TPayload;
  conflictPolicy: ConflictPolicy;
  expiresAt?: string;
}

/**
 * Discriminated operation policy. The type system makes automatic replay
 * impossible to request for destructive work and requires idempotency for
 * replayable writes.
 */
export type SyncOperation<TPayload extends JsonObject = JsonObject> = SyncOperationBase<TPayload> & (
  | {
      safety: "read";
      idempotencyKey?: string;
      requiresForeground: boolean;
      requiresConfirmation: false;
    }
  | {
      safety: "idempotent-write";
      idempotencyKey: string;
      requiresForeground: boolean;
      requiresConfirmation: boolean;
    }
  | {
      safety: "destructive";
      idempotencyKey?: string;
      conflictPolicy: "manual" | "reject";
      requiresForeground: true;
      requiresConfirmation: true;
    }
);

export interface SyncReceipt {
  operationId: string;
  state: "queued" | "running" | "succeeded" | "failed" | "cancelled" | "conflict";
  submittedAt: string;
}

export interface SyncService {
  enqueue(operation: SyncOperation, options?: ContractCallOptions): Promise<ContractResult<SyncReceipt>>;
  get(operationId: string, options?: ContractCallOptions): Promise<ContractResult<SyncReceipt | null>>;
  cancel(operationId: string, options?: ContractCallOptions): Promise<ContractResult<boolean>>;
  subscribe(listener: (receipt: SyncReceipt) => void): Unsubscribe;
}

export interface EventEnvelope<TPayload extends JsonValue = JsonValue> {
  id: string;
  type: string;
  version: string;
  source: string;
  timestamp: string;
  payload: TPayload;
  correlationId?: string;
  causationId?: string;
}

export interface EventBusService {
  publish<TPayload extends JsonValue>(event: EventEnvelope<TPayload>): Promise<ContractResult<void>>;
  subscribe<TPayload extends JsonValue = JsonValue>(
    type: string,
    listener: (event: EventEnvelope<TPayload>) => void,
    options?: { signal?: AbortSignal; replayLatest?: boolean },
  ): Unsubscribe;
}

export interface NavigationTarget {
  route: string;
  params?: Record<string, string>;
  query?: Record<string, string | string[]>;
  state?: JsonObject;
}

export interface NavigationService {
  current(): NavigationTarget;
  navigate(target: NavigationTarget, options?: { replace?: boolean }): Promise<ContractResult<void>>;
  back(fallback?: NavigationTarget): Promise<ContractResult<void>>;
  setTitle(title: string): void;
  setDirtyState(input: { dirty: boolean; reason?: string }): void;
  subscribe(listener: (target: NavigationTarget) => void): Unsubscribe;
}

export interface NotificationContext {
  available: boolean;
  permission: NotificationPermission | "unsupported";
  installationId?: string;
  subscriptionId?: string;
  reason?: string;
}

export interface NotificationService {
  getContext(): Promise<ContractResult<NotificationContext>>;
  requestPermission(): Promise<ContractResult<NotificationContext>>;
  ensureRegistered(input?: { appId?: string; tags?: string[] }): Promise<ContractResult<NotificationContext>>;
  setBadge(count?: number): Promise<ContractResult<void>>;
  clearBadge(): Promise<ContractResult<void>>;
  subscribe(listener: (context: NotificationContext) => void): Unsubscribe;
}

export interface NetworkSnapshot {
  online: boolean;
  effectiveType?: "slow-2g" | "2g" | "3g" | "4g";
  saveData?: boolean;
  changedAt: string;
}

export interface NetworkService {
  getSnapshot(): NetworkSnapshot;
  subscribe(listener: (snapshot: NetworkSnapshot) => void): Unsubscribe;
}

export interface UpdateSnapshot {
  state: "idle" | "checking" | "available" | "downloading" | "ready" | "activating" | "failed";
  currentVersion: string;
  availableVersion?: string;
  mandatory: boolean;
  releaseNotesUrl?: string;
  errorMessage?: string;
}

export interface UpdateService {
  getSnapshot(): UpdateSnapshot;
  check(): Promise<ContractResult<UpdateSnapshot>>;
  prepare(): Promise<ContractResult<UpdateSnapshot>>;
  activate(options?: { reload?: boolean; force?: boolean }): Promise<ContractResult<void>>;
  defer(until?: string): Promise<ContractResult<void>>;
  subscribe(listener: (snapshot: UpdateSnapshot) => void): Unsubscribe;
}

export interface DeviceSnapshot {
  formFactor: "phone" | "tablet" | "desktop" | "tv" | "unknown";
  displayMode: "browser" | "standalone" | "minimal-ui" | "fullscreen" | "unknown";
  orientation: "portrait" | "landscape" | "unknown";
  pointer: "coarse" | "fine" | "none" | "unknown";
  reducedMotion: boolean;
  colorScheme: "light" | "dark" | "unknown";
  locale: string;
  timeZone: string;
  safeArea?: { top: number; right: number; bottom: number; left: number };
}

export interface DeviceService {
  getSnapshot(): DeviceSnapshot;
  subscribe(listener: (snapshot: DeviceSnapshot) => void): Unsubscribe;
}

export interface TelemetryService {
  event(name: string, attributes?: JsonObject): void;
  error(error: unknown, context?: JsonObject): void;
  startSpan(name: string, attributes?: JsonObject): {
    setAttribute(name: string, value: string | number | boolean): void;
    end(status?: "ok" | "error"): void;
  };
}

export interface ShellServices {
  auth: AuthService;
  http: HttpService;
  graphql: GraphqlService;
  realtime: RealtimeService;
  storage: StorageService;
  cache: CacheService;
  sync: SyncService;
  events: EventBusService;
  navigation: NavigationService;
  notifications: NotificationService;
  network: NetworkService;
  updates: UpdateService;
  device: DeviceService;
  telemetry: TelemetryService;
}
