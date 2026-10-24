import type { ContractResult } from "./errors.js";
import type { JsonObject, JsonValue } from "./json.js";
import type {
  CacheClassification,
  CacheStrategy,
  ConflictPolicy,
  EventEnvelope,
} from "./services.js";
import type { CapabilityRequirement, ContractVersionRange, ShellRuntimeV1 } from "./runtime.js";

export type ModuleExecutionMode = "inline" | "iframe" | "worker";

export interface SchemaReference {
  uri: string;
  integrity?: string;
}

export interface ModuleIoDefinition {
  propsSchema: SchemaReference;
  eventsOut: Array<{ type: string; version: string; schema: SchemaReference; description: string }>;
  commandsIn: Array<{
    name: string;
    version: string;
    requestSchema: SchemaReference;
    responseSchema?: SchemaReference;
    description: string;
  }>;
}

export interface ModuleOfflinePolicy {
  availableOffline: boolean;
  fallback: "hide" | "message" | "read-only" | "cached-view";
  cache: {
    classification: CacheClassification;
    strategy: CacheStrategy;
    maxAgeSeconds?: number;
  };
  mutations: ModuleMutationPolicy;
}

export type ModuleMutationPolicy =
  | {
      allowed: false;
      safety: "read";
      conflictPolicy: ConflictPolicy;
      requiresForeground: boolean;
      requiresConfirmation: false;
    }
  | {
      allowed: true;
      safety: "idempotent-write";
      conflictPolicy: ConflictPolicy;
      requiresForeground: boolean;
      requiresConfirmation: boolean;
    }
  | {
      allowed: true;
      safety: "destructive";
      conflictPolicy: "manual" | "reject";
      requiresForeground: true;
      requiresConfirmation: true;
    };

export interface ModuleSecurityPolicy {
  trust: "first-party" | "partner" | "untrusted";
  requiredRoles?: string[];
  requiredPermissions?: string[];
  allowedOrigins?: string[];
  contentSecurityPolicy?: string;
  handlesSensitiveData: boolean;
}

export interface ModuleManifestV1 {
  $schema?: string;
  kind: "suncoast.module";
  manifestVersion: "1.0";
  contract: {
    name: "@dotcomrow/shell-contract";
    supported: ContractVersionRange;
  };
  identity: {
    moduleKey: string;
    displayName: string;
    description: string;
    version: string;
    buildId: string;
    provider: string;
  };
  execution: {
    mode: ModuleExecutionMode;
    entry: string;
    exportName: string;
    integrity?: string;
    preload: "none" | "intent" | "visible" | "eager";
  };
  capabilities: CapabilityRequirement[];
  io: ModuleIoDefinition;
  offline: ModuleOfflinePolicy;
  security: ModuleSecurityPolicy;
  lifecycle: {
    supportsUpdate: boolean;
    supportsSuspend: boolean;
    supportsHydration: boolean;
    unmountTimeoutMs: number;
  };
  observability: {
    namespace: string;
    exposesHealth: boolean;
  };
  metadata?: JsonObject;
}

export interface ModuleCreateContext<TProps extends JsonObject = JsonObject> {
  runtime: ShellRuntimeV1;
  props: TProps;
}

export interface ModuleMountContext {
  element: HTMLElement;
}

export interface ModuleCommand<TPayload extends JsonValue = JsonValue> {
  id: string;
  name: string;
  version: string;
  payload: TPayload;
  correlationId?: string;
}

export interface ModuleHealth {
  status: "healthy" | "degraded" | "unhealthy";
  message?: string;
  details?: JsonObject;
}

export interface ModuleInstance<TProps extends JsonObject = JsonObject> {
  init?(): Promise<void> | void;
  mount(context: ModuleMountContext): Promise<void> | void;
  update?(props: TProps): Promise<void> | void;
  handleCommand?(command: ModuleCommand): Promise<ContractResult<JsonValue | void>> | ContractResult<JsonValue | void>;
  suspend?(reason: string): Promise<void> | void;
  resume?(): Promise<void> | void;
  health?(): Promise<ModuleHealth> | ModuleHealth;
  unmount(): Promise<void> | void;
}

export interface ModuleDefinitionV1<TProps extends JsonObject = JsonObject> {
  manifest: ModuleManifestV1;
  create(context: ModuleCreateContext<TProps>): ModuleInstance<TProps>;
}

export type ModuleEvent<TPayload extends JsonValue = JsonValue> = EventEnvelope<TPayload>;
