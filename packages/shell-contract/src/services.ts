import type { ContractError, ContractErrorCode, ContractResult } from "./errors.js";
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
  /** Prefer the shell-owned shared WebSocket; use http only for a target without GraphQL WebSocket support. */
  transport?: "http" | "websocket";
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

/** Complete durable preference state for the authenticated external identity. */
export interface UserPreferencesSnapshot {
  /** Provider-prefixed stable identity, for example `github:5787234`. */
  userId: string;
  preferences: JsonObject;
}

export interface PreferencesService {
  /** Returns null when the authenticated user has not created preferences yet. */
  get(options?: ContractCallOptions): Promise<ContractResult<UserPreferencesSnapshot | null>>;
  create(
    preferences: JsonObject,
    options?: ContractCallOptions,
  ): Promise<ContractResult<UserPreferencesSnapshot>>;
  /** Atomically sets one RFC 6901 JSON Pointer without replacing unrelated values. */
  set(
    path: string,
    value: JsonValue,
    options?: ContractCallOptions,
  ): Promise<ContractResult<UserPreferencesSnapshot>>;
  /** Omit path to delete the complete preference entry. */
  delete(
    path?: string,
    options?: ContractCallOptions,
  ): Promise<ContractResult<UserPreferencesSnapshot | null>>;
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
  /** Tags support explicit invalidation without exposing application cache keys. */
  tags?: string[];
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
export type SyncExecutionKind = "http" | "graphql";
export type SyncState = "queued" | "running" | "succeeded" | "failed" | "cancelled" | "conflict";

/** Serializable HTTP request executed later through the shell-owned HTTP service. */
export interface SyncHttpExecution {
  kind: "http";
  request: {
    target: string;
    path: string;
    method?: "GET" | "HEAD" | "POST" | "PUT" | "PATCH" | "DELETE";
    headers?: Record<string, string>;
    query?: Record<string, string | number | boolean | null>;
    body?: JsonValue | string;
    audience?: string;
    scopes?: string[];
    cacheMode?: "default" | "bypass" | "refresh";
  };
}

/** Serializable GraphQL request executed later through the shell-owned GraphQL service. */
export interface SyncGraphqlExecution {
  kind: "graphql";
  request: {
    target: string;
    document: string;
    operationName?: string;
    variables?: JsonObject;
    cacheMode?: "default" | "bypass" | "refresh";
  };
}

export type SyncExecution = SyncHttpExecution | SyncGraphqlExecution;

export interface SyncRetryPolicy {
  /** Total execution attempts, including the first attempt. */
  maxAttempts: number;
  initialDelayMs: number;
  maxDelayMs: number;
  backoffMultiplier: number;
  /** Only these stable contract errors may be replayed automatically. */
  retryableCodes?: ContractErrorCode[];
}

/** Manifest declaration consumed by hosts and application-building tools. */
export type SyncOperationDeclaration = JsonObject & {
  type: string;
  version: string;
  description: string;
  safety: SyncSafety;
  executionKinds: SyncExecutionKind[];
  /** Named shell-owned HTTP or GraphQL targets this operation may execute against. */
  targets: string[];
  /** Required when `http` is allowed; exact methods and paths accepted for this operation type. */
  httpMethods?: Array<"GET" | "HEAD" | "POST" | "PUT" | "PATCH" | "DELETE">;
  httpPaths?: string[];
  /** Required when `graphql` is allowed; anonymous queued GraphQL operations are not permitted. */
  graphqlOperationNames?: string[];
  automaticReplay: boolean;
  requiresForeground: boolean;
  requiresConfirmation: boolean;
};

export type SyncCapabilityConfiguration = JsonObject & {
  operations: SyncOperationDeclaration[];
  maxQueuedOperations?: number;
  maxPayloadBytes?: number;
  maxResultBytes?: number;
  purgePendingOnIdentityChange?: boolean;
};

interface SyncOperationBase<TPayload extends JsonObject> {
  type: string;
  version: string;
  payload: TPayload;
  execution: SyncExecution;
  conflictPolicy: ConflictPolicy;
  /** Optional stable key used to collapse duplicate queued operations in the same scope. */
  deduplicationKey?: string;
  /** Do not attempt the operation before this ISO timestamp. */
  notBefore?: string;
  expiresAt?: string;
  retry?: SyncRetryPolicy;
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
  operationType: string;
  operationVersion: string;
  operationSafety: SyncSafety;
  requiresForeground: boolean;
  requiresConfirmation: boolean;
  state: SyncState;
  submittedAt: string;
  updatedAt: string;
  attemptCount: number;
  nextAttemptAt?: string;
  startedAt?: string;
  completedAt?: string;
  result?: JsonValue;
  error?: ContractError;
  owner: {
    appId: string;
    siteKey: string;
    releaseChannel: string;
    moduleKey: string;
    subject: string;
  };
}

export interface SyncListOptions extends ContractCallOptions {
  states?: SyncState[];
  operationTypes?: string[];
  limit?: number;
}

export interface SyncEnqueueOptions extends ContractCallOptions {
  /** Required when the operation declares requiresConfirmation. */
  confirmed?: boolean;
}

export interface SyncRetryOptions extends ContractCallOptions {
  /** Required again when retrying an operation that declares requiresConfirmation. */
  confirmed?: boolean;
}

export interface SyncFlushOptions extends ContractCallOptions {
  /** Foreground-only and destructive operations are never executed unless this is true. */
  foreground?: boolean;
  operationIds?: string[];
}

export interface SyncService {
  enqueue(operation: SyncOperation, options?: SyncEnqueueOptions): Promise<ContractResult<SyncReceipt>>;
  get(operationId: string, options?: ContractCallOptions): Promise<ContractResult<SyncReceipt | null>>;
  list(options?: SyncListOptions): Promise<ContractResult<SyncReceipt[]>>;
  cancel(operationId: string, options?: ContractCallOptions): Promise<ContractResult<boolean>>;
  retry(operationId: string, options?: SyncRetryOptions): Promise<ContractResult<SyncReceipt>>;
  flush(options?: SyncFlushOptions): Promise<ContractResult<SyncReceipt[]>>;
  subscribe(listener: (receipt: SyncReceipt) => void): Unsubscribe;
}

export type OperationPriority = "urgent" | "high" | "normal" | "low" | "bulk";

export type OperationState =
  | "accepted"
  | "queued"
  | "scheduled"
  | "leased"
  | "running"
  | "retry-scheduled"
  | "succeeded"
  | "failed"
  | "cancel-requested"
  | "cancelled"
  | "expired"
  | "dead-lettered";

export interface OperationSchemaReference {
  uri: string;
  integrity?: string;
}

export type OperationNotificationChannel = "in-app" | "browser-push";

export type OperationNotificationPolicy = JsonObject & {
  channels: OperationNotificationChannel[];
  states: Array<"succeeded" | "failed" | "cancelled" | "expired" | "dead-lettered">;
};

export type OperationAuthorizationPolicy = JsonObject & {
  submitAction: string;
  viewAction?: string;
  cancelAction?: string;
  retryAction?: string;
};

/** Server-side operation policy declared by a module and enforced by the shell. */
export type OperationDeclaration = JsonObject & {
  type: string;
  version: string;
  description: string;
  handler: string;
  operation: string;
  requestSchema: OperationSchemaReference;
  resultSchema: OperationSchemaReference;
  progressSchema?: OperationSchemaReference;
  safety: SyncSafety;
  idempotencyRequired: boolean;
  offlineEligible: boolean;
  cancelable: boolean;
  defaultPriority: OperationPriority;
  allowedPriorities: OperationPriority[];
  maxPayloadBytes: number;
  maxResultBytes: number;
  defaultTimeoutSeconds: number;
  maxQueueSeconds: number;
  maxAttempts: number;
  requiresForeground: boolean;
  requiresConfirmation: boolean;
  /** Resource kinds this operation is permitted to reference. Empty or omitted means no resource reference. */
  resourceKinds?: string[];
  /** Searchable classification labels for catalogs and application-building tools. */
  tags?: string[];
  /** How long the authoritative result remains queryable after terminal completion. */
  resultRetentionSeconds?: number;
  terminalNotification?: OperationNotificationPolicy;
  authorization?: OperationAuthorizationPolicy;
};

/** Exact named targets and GraphQL operations the shell may use for durable work. */
export type OperationsCapabilityConfiguration = JsonObject & {
  target: string;
  realtimeTarget: string;
  submitOperationName: string;
  getOperationName: string;
  listOperationName: string;
  cancelOperationName?: string;
  retryOperationName?: string;
  streamOperationName: string;
  /** Optional filtered multi-operation subscription carried by the shared GraphQL WebSocket. */
  watchOperationsName?: string;
  operations: OperationDeclaration[];
  maxOutstandingOperations?: number;
  maxPayloadBytes?: number;
  maxResultBytes?: number;
  /** @deprecated Retained for older manifests; current hosts reconnect the shared WebSocket without polling. */
  pollFallbackMs?: number;
  maxWatchItems?: number;
};

export type OperationResourceReference = JsonObject & {
  kind: string;
  id: string;
  displayName?: string;
  uri?: string;
  version?: string;
  attributes?: JsonObject;
};

export type OperationNotificationRequest = JsonObject & {
  channels?: OperationNotificationChannel[];
  states?: Array<"succeeded" | "failed" | "cancelled" | "expired" | "dead-lettered">;
};

export interface OperationRequest<TPayload extends JsonObject = JsonObject> {
  type: string;
  version: string;
  payload: TPayload;
  idempotencyKey?: string;
  priority?: OperationPriority;
  notBefore?: string;
  expiresAt?: string;
  correlationId?: string;
  causationId?: string;
  parentOperationId?: string;
  resource?: OperationResourceReference;
  notification?: OperationNotificationRequest;
  metadata?: JsonObject;
}

export interface OperationProgress<TPayload extends JsonValue = JsonValue> {
  sequence: number;
  percent?: number;
  phase?: string;
  current?: number;
  total?: number;
  unit?: string;
  message?: string;
  payload?: TPayload;
  updatedAt: string;
}

export interface OperationChildSummary {
  total: number;
  active: number;
  succeeded: number;
  failed: number;
  cancelled: number;
}

export interface OperationWarning {
  code: string;
  message: string;
  details?: JsonObject;
}

export interface OperationLink {
  rel: string;
  href: string;
  label?: string;
}

export type OperationAvailableAction = "cancel" | "retry";

export interface OperationReceipt<TResult extends JsonValue = JsonValue, TProgress extends JsonValue = JsonValue> {
  operationId: string;
  operationType: string;
  operationVersion: string;
  state: OperationState;
  priority: OperationPriority;
  submittedAt: string;
  updatedAt: string;
  notBefore?: string;
  expiresAt?: string;
  leasedAt?: string;
  startedAt?: string;
  completedAt?: string;
  nextAttemptAt?: string;
  attemptCount: number;
  maxAttempts: number;
  queuePosition?: number;
  estimatedStartAt?: string;
  cancelable: boolean;
  progress?: OperationProgress<TProgress>;
  result?: TResult;
  resultExpiresAt?: string;
  error?: ContractError;
  warnings?: OperationWarning[];
  links?: OperationLink[];
  availableActions?: OperationAvailableAction[];
  correlationId?: string;
  causationId?: string;
  parentOperationId?: string;
  rootOperationId?: string;
  resource?: OperationResourceReference;
  children?: OperationChildSummary;
  owner: {
    appId: string;
    siteKey: string;
    releaseChannel: string;
    moduleKey: string;
    subject: string;
    tenantId?: string;
    organizationId?: string;
  };
}

export interface OperationSubmitOptions extends ContractCallOptions {
  /** Required when the operation declaration requires an explicit confirmation. */
  confirmed?: boolean;
}

export interface OperationListOptions extends ContractCallOptions {
  states?: OperationState[];
  operationTypes?: string[];
  limit?: number;
  cursor?: string;
  includeTerminal?: boolean;
  resourceKinds?: string[];
  resourceIds?: string[];
}

export interface OperationListPage<TResult extends JsonValue = JsonValue> {
  items: OperationReceipt<TResult>[];
  nextCursor?: string;
  hasMore: boolean;
}

export interface OperationWatchOptions extends OperationListOptions {
  /** Emit the current matching set before listening for later changes. Defaults to true. */
  emitInitial?: boolean;
}

export interface OperationRetryOptions extends ContractCallOptions {
  confirmed?: boolean;
}

export interface OperationService {
  submit<TPayload extends JsonObject = JsonObject, TResult extends JsonValue = JsonValue>(
    request: OperationRequest<TPayload>,
    options?: OperationSubmitOptions,
  ): Promise<ContractResult<OperationReceipt<TResult>>>;
  get<TResult extends JsonValue = JsonValue>(
    operationId: string,
    options?: ContractCallOptions,
  ): Promise<ContractResult<OperationReceipt<TResult> | null>>;
  list<TResult extends JsonValue = JsonValue>(
    options?: OperationListOptions,
  ): Promise<ContractResult<OperationReceipt<TResult>[]>>;
  listPage<TResult extends JsonValue = JsonValue>(
    options?: OperationListOptions,
  ): Promise<ContractResult<OperationListPage<TResult>>>;
  cancel(operationId: string, options?: ContractCallOptions): Promise<ContractResult<OperationReceipt>>;
  retry(operationId: string, options?: OperationRetryOptions): Promise<ContractResult<OperationReceipt>>;
  subscribe<TResult extends JsonValue = JsonValue, TProgress extends JsonValue = JsonValue>(
    operationId: string,
    listener: (receipt: OperationReceipt<TResult, TProgress>) => void,
    options?: ContractCallOptions,
  ): Promise<ContractResult<RealtimeSubscription<JsonValue>>>;
  watch<TResult extends JsonValue = JsonValue, TProgress extends JsonValue = JsonValue>(
    listener: (receipt: OperationReceipt<TResult, TProgress>) => void,
    options?: OperationWatchOptions,
  ): Promise<ContractResult<RealtimeSubscription<JsonValue>>>;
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
  email?: string;
  emailValidationId?: string;
  emailValidationStatus?: "pending" | "validated" | "failed" | "expired";
  routineNotificationsEnabled?: boolean;
}

export interface NotificationEnrollmentInput {
  email: string;
  tags?: string[];
}

/** A declarative notification action. Hosts execute only the associated URL; arbitrary code is never transported. */
export interface BrowserNotificationAction {
  /** Stable within the notification and reported when the action is selected. */
  id: string;
  label: string;
  /** Same-origin application URL opened when this action is selected. */
  url?: string;
  /** Optional action icon. Native platforms may ignore it. */
  iconUrl?: string;
}

/** Normalized message delivered by Web Push or a foreground notification transport. */
export interface BrowserNotificationMessage {
  id?: string;
  source: string;
  title: string;
  body?: string;
  /** Default same-origin application URL for a body click. */
  url?: string;
  iconUrl?: string;
  badgeUrl?: string;
  /** Large illustrative image. Native platforms may ignore it. */
  imageUrl?: string;
  tag?: string;
  tone?: ToastTone;
  actions: BrowserNotificationAction[];
  data: JsonObject;
  receivedAt: string;
}

export interface BrowserNotificationInteraction {
  notification: BrowserNotificationMessage;
  kind: "body" | "action";
  actionId?: string;
  targetUrl?: string;
  occurredAt: string;
}

export interface NotificationPresentationCapabilities {
  /** Runtime-advertised native action limit. Zero means action buttons are unavailable or unknown. */
  maximumNativeActions: number;
  maximumContractActions: number;
  nativeActions: "best-effort";
  largeImage: "best-effort";
  foregroundPresentation: "toast";
}

export interface NotificationService {
  getContext(): Promise<ContractResult<NotificationContext>>;
  requestPermission(): Promise<ContractResult<NotificationContext>>;
  ensureRegistered(input?: { appId?: string; tags?: string[] }): Promise<ContractResult<NotificationContext>>;
  enroll(input: NotificationEnrollmentInput): Promise<ContractResult<NotificationContext>>;
  setRoutineNotificationsEnabled(enabled: boolean): Promise<ContractResult<NotificationContext>>;
  setBadge(count?: number): Promise<ContractResult<void>>;
  clearBadge(): Promise<ContractResult<void>>;
  subscribe(listener: (context: NotificationContext) => void): Unsubscribe;
  getPresentationCapabilities(): NotificationPresentationCapabilities;
  /** Receives a normalized notification while this application has an open client. */
  subscribeReceived(listener: (notification: BrowserNotificationMessage) => void): Unsubscribe;
  /** Receives native notification body/action selections routed back to this application. */
  subscribeInteraction(listener: (interaction: BrowserNotificationInteraction) => void): Unsubscribe;
}

/** In-application toast tone. Hosts own the visual color, icon, placement, and accessibility treatment. */
export type ToastTone = "neutral" | "info" | "success" | "warning" | "error";
export type ToastActionAppearance = "default" | "primary" | "danger";
export type ToastDismissReason = "action" | "api" | "cleared" | "deduplicated" | "evicted" | "expired" | "owner-unmounted";

export interface ToastAction {
  /** Stable within one toast and returned to the originating action callback. */
  id: string;
  label: string;
  appearance?: ToastActionAppearance;
  disabled?: boolean;
  /** Defaults to true. Set false when the callback must update or dismiss the toast after asynchronous work. */
  dismissOnSelect?: boolean;
}

export interface ToastInput {
  tone?: ToastTone;
  subject: string;
  body?: string;
  /** Optional compact status or application icon displayed beside the text. */
  iconUrl?: string;
  /** Optional illustrative image. Hosts validate the URL and preserve text-only accessibility. */
  imageUrl?: string;
  imageAlt?: string;
  actions?: ToastAction[];
  /** Auto-dismiss delay. Omit for the host default. Ignored when persistent is true. */
  durationMs?: number;
  persistent?: boolean;
  /** Replaces an existing toast from the same module instance instead of adding another. */
  dedupeKey?: string;
  ariaLive?: "off" | "polite" | "assertive";
}

export interface ToastUpdateInput {
  tone?: ToastTone;
  subject?: string;
  body?: string;
  iconUrl?: string;
  imageUrl?: string;
  imageAlt?: string;
  actions?: ToastAction[];
  durationMs?: number;
  persistent?: boolean;
  ariaLive?: "off" | "polite" | "assertive";
}

export interface ToastSnapshot {
  id: string;
  tone: ToastTone;
  subject: string;
  body?: string;
  iconUrl?: string;
  imageUrl?: string;
  imageAlt?: string;
  actions: ToastAction[];
  durationMs: number;
  persistent: boolean;
  dedupeKey?: string;
  ariaLive: "off" | "polite" | "assertive";
  createdAt: string;
  updatedAt: string;
}

export interface ToastActionEvent {
  toast: ToastSnapshot;
  actionId: string;
}

export interface ToastShowOptions extends ContractCallOptions {
  /** Runs only for actions selected on this toast and is removed when its owner unmounts. */
  onAction?: (event: ToastActionEvent) => Promise<void> | void;
}

export interface ToastService {
  getSnapshot(): ToastSnapshot[];
  show(input: ToastInput, options?: ToastShowOptions): Promise<ContractResult<ToastSnapshot>>;
  update(id: string, input: ToastUpdateInput): Promise<ContractResult<ToastSnapshot>>;
  dismiss(id: string): Promise<ContractResult<void>>;
  clear(): Promise<ContractResult<number>>;
  subscribe(listener: (toasts: ToastSnapshot[]) => void): Unsubscribe;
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
  preferences: PreferencesService;
  realtime: RealtimeService;
  storage: StorageService;
  cache: CacheService;
  sync: SyncService;
  operations: OperationService;
  events: EventBusService;
  navigation: NavigationService;
  notifications: NotificationService;
  network: NetworkService;
  toasts: ToastService;
  updates: UpdateService;
  device: DeviceService;
  telemetry: TelemetryService;
}
