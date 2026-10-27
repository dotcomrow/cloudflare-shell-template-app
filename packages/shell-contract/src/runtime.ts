import type { JsonObject } from "./json.js";
import type { ShellServices } from "./services.js";

export const SUNCOAST_SHELL_CONTRACT_NAME = "@dotcomrow/shell-contract" as const;
export const SUNCOAST_SHELL_CONTRACT_VERSION = "1.3.0" as const;

export type ReleaseChannel = "development" | "preview" | "production";
export type CapabilityRequirementLevel = "required" | "optional";

export type ShellCapabilityName =
  | "auth"
  | "cache"
  | "device"
  | "events"
  | "graphql"
  | "http"
  | "navigation"
  | "network"
  | "notifications"
  | "operations"
  | "realtime"
  | "storage"
  | "sync"
  | "telemetry"
  | "updates";

export interface ContractVersionRange {
  minimum: string;
  maximumExclusive?: string;
}

export interface CapabilityRequirement {
  name: ShellCapabilityName;
  level: CapabilityRequirementLevel;
  reason: string;
  configuration?: JsonObject;
}

export interface CapabilityGrant {
  name: ShellCapabilityName;
  available: boolean;
  version: string;
  reason?: string;
  limits?: JsonObject;
}

export interface ShellIdentity {
  name: string;
  version: string;
  buildId: string;
  contractVersion: string;
}

export interface ApplicationIdentity {
  appId: string;
  siteKey: string;
  releaseChannel: ReleaseChannel;
  slug: string;
  tenantId?: string;
  organizationId?: string;
  locale: string;
}

export interface ModuleIdentity {
  moduleKey: string;
  moduleVersion: string;
  instanceId: string;
  buildId?: string;
}

/** Complete host-owned context passed to a contract-v1 module instance. */
export interface ShellRuntimeV1 {
  contract: {
    name: typeof SUNCOAST_SHELL_CONTRACT_NAME;
    version: string;
  };
  shell: ShellIdentity;
  app: ApplicationIdentity;
  module: ModuleIdentity;
  capabilities: CapabilityGrant[];
  services: ShellServices;
  signal: AbortSignal;
}
