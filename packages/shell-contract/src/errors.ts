import type { JsonObject } from "./json.js";

export type ContractErrorCode =
  | "ABORTED"
  | "AUTHENTICATION_REQUIRED"
  | "AUTHORIZATION_DENIED"
  | "CAPABILITY_UNAVAILABLE"
  | "CONFLICT"
  | "INCOMPATIBLE_CONTRACT"
  | "INVALID_INPUT"
  | "NETWORK_UNAVAILABLE"
  | "NOT_FOUND"
  | "OFFLINE_NOT_SUPPORTED"
  | "QUOTA_EXCEEDED"
  | "RATE_LIMITED"
  | "SCHEMA_MISMATCH"
  | "SERVICE_UNAVAILABLE"
  | "TIMEOUT"
  | "UPDATE_REQUIRED"
  | "UNKNOWN";

/** Stable, serializable failure shape returned across all shell services. */
export interface ContractError {
  code: ContractErrorCode;
  message: string;
  retryable: boolean;
  correlationId?: string;
  retryAfterMs?: number;
  details?: JsonObject;
  cause?: ContractError;
}

export type ContractResult<T> =
  | { ok: true; value: T; correlationId?: string }
  | { ok: false; error: ContractError; correlationId?: string };

export function contractSuccess<T>(value: T, correlationId?: string): ContractResult<T> {
  return correlationId ? { ok: true, value, correlationId } : { ok: true, value };
}

export function contractFailure<T = never>(error: ContractError): ContractResult<T> {
  return error.correlationId
    ? { ok: false, error, correlationId: error.correlationId }
    : { ok: false, error };
}
