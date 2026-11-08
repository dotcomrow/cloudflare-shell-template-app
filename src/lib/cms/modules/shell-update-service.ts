"use client";

import {
  contractFailure,
  contractSuccess,
} from "@dotcomrow/shell-contract";
import type {
  ContractErrorCode,
  ContractResult,
  ShellServices,
  UpdateSnapshot,
} from "@dotcomrow/shell-contract";
import {
  classifyShellUpdateRegistration,
  ShellUpdateAbortedError,
  ShellUpdateTimeoutError,
  shouldSurfaceShellUpdateWorker,
  waitForShellUpdateResult,
} from "./shell-update-policy";

const UPDATE_CHANNEL_NAME = "suncoast-shell-updates-v1";
const DEFER_UNTIL_STORAGE_KEY = "suncoast.shell.updates.defer-until.v1";
const UPDATE_CHECK_THROTTLE_MS = 5 * 60 * 1000;
const PREPARE_TIMEOUT_MS = 30 * 1000;
const ACTIVATION_TIMEOUT_MS = 15 * 1000;
const UPDATE_CHECK_TIMEOUT_MS = 15 * 1000;
const RELEASE_METADATA_URL = "/release-metadata.json";

type CreateShellUpdateServiceInput = {
  currentVersion: string;
  signal: AbortSignal;
  getBlockingReason(): string | undefined;
};

type UpdateBroadcastMessage = {
  sourceId: string;
  snapshot: UpdateSnapshot;
};

const listeners = new Set<(snapshot: UpdateSnapshot) => void>();
const observedRegistrations = new WeakSet<ServiceWorkerRegistration>();
const observedWorkers = new WeakSet<ServiceWorker>();
const sourceId = typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
  ? crypto.randomUUID()
  : `update-${Date.now()}-${Math.random().toString(16).slice(2)}`;

let snapshot: UpdateSnapshot = {
  state: "idle",
  currentVersion: "unknown",
  mandatory: false,
};
let channel: BroadcastChannel | null = null;
let managerStarted = false;
let sessionDeferred = false;
let lastAutomaticCheckAt = 0;
let activationReloadRequested = false;
let registrationUpdateInFlight: Promise<ServiceWorkerRegistration> | null = null;
let releaseMetadataInFlight: Promise<{ version: string } | null> | null = null;
let latestReleaseMetadata: { version: string } | null = null;

function failure<T>(
  code: ContractErrorCode,
  message: string,
  retryable = false,
): ContractResult<T> {
  return contractFailure({ code, message, retryable });
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function shellUpdateSupported(): boolean {
  return typeof window !== "undefined"
    && typeof navigator !== "undefined"
    && "serviceWorker" in navigator;
}

function readDeferredUntil(): number | null {
  try {
    const raw = window.localStorage.getItem(DEFER_UNTIL_STORAGE_KEY);
    if (!raw) return null;
    const parsed = Date.parse(raw);
    if (Number.isFinite(parsed) && parsed > Date.now()) return parsed;
    window.localStorage.removeItem(DEFER_UNTIL_STORAGE_KEY);
  } catch {
    // Update deferral is advisory. Storage denial must not disable updates.
  }
  return null;
}

function updateDeferred(): boolean {
  return sessionDeferred || readDeferredUntil() !== null;
}

function publish(next: UpdateSnapshot, broadcast = true): UpdateSnapshot {
  snapshot = next;
  listeners.forEach((listener) => listener({ ...snapshot }));
  if (broadcast) {
    channel?.postMessage({ sourceId, snapshot } satisfies UpdateBroadcastMessage);
  }
  return snapshot;
}

function waitingSnapshot(currentVersion: string): UpdateSnapshot {
  return {
    state: updateDeferred() ? "available" : "ready",
    currentVersion,
    availableVersion: latestReleaseMetadata?.version ?? "pending-service-worker",
    ...(latestReleaseMetadata ? { releaseNotesUrl: RELEASE_METADATA_URL } : {}),
    mandatory: false,
  };
}

async function refreshReleaseMetadata(): Promise<void> {
  if (releaseMetadataInFlight) {
    await releaseMetadataInFlight;
    return;
  }
  const request = fetch(RELEASE_METADATA_URL, {
    method: "GET",
    cache: "no-store",
    credentials: "same-origin",
    headers: { accept: "application/json" },
  })
    .then(async (response) => {
      if (!response.ok) return null;
      const payload = await response.json() as Record<string, unknown>;
      const version = typeof payload.version === "string" ? payload.version.trim() : "";
      return version ? { version } : null;
    })
    .catch(() => null)
    .finally(() => {
      if (releaseMetadataInFlight === request) releaseMetadataInFlight = null;
    });
  releaseMetadataInFlight = request;
  const metadata = await request;
  if (metadata) latestReleaseMetadata = metadata;
}

function publishWaitingSnapshot(currentVersion: string): void {
  publish(waitingSnapshot(currentVersion));
  void refreshReleaseMetadata().then(async () => {
    const registration = await navigator.serviceWorker.getRegistration();
    if (registration?.waiting && navigator.serviceWorker.controller) {
      publish(waitingSnapshot(currentVersion));
    }
  });
}

function observeWorker(worker: ServiceWorker, currentVersion: string): void {
  if (observedWorkers.has(worker)) return;
  observedWorkers.add(worker);

  const handleStateChange = () => {
    const surfaceUpdate = shouldSurfaceShellUpdateWorker(Boolean(navigator.serviceWorker.controller));
    if (worker.state === "installing") {
      if (surfaceUpdate) {
        publish({ ...snapshot, state: "downloading", currentVersion, mandatory: false });
      }
      return;
    }
    if (worker.state === "installed") {
      if (navigator.serviceWorker.controller) publishWaitingSnapshot(currentVersion);
      return;
    }
    if (surfaceUpdate && worker.state === "redundant" && snapshot.state === "downloading") {
      publish({
        state: "failed",
        currentVersion,
        mandatory: false,
        errorMessage: "The service-worker update became redundant before activation.",
      });
    }
  };

  worker.addEventListener("statechange", handleStateChange);
  handleStateChange();
}

function observeRegistration(registration: ServiceWorkerRegistration, currentVersion: string): void {
  if (observedRegistrations.has(registration)) return;
  observedRegistrations.add(registration);
  if (registration.installing) observeWorker(registration.installing, currentVersion);
  if (registration.waiting && navigator.serviceWorker.controller) {
    publishWaitingSnapshot(currentVersion);
  }
  registration.addEventListener("updatefound", () => {
    const worker = registration.installing;
    if (worker) observeWorker(worker, currentVersion);
  });
}

async function currentRegistration(currentVersion: string): Promise<ServiceWorkerRegistration | null> {
  const registration = await navigator.serviceWorker.getRegistration();
  if (registration) observeRegistration(registration, currentVersion);
  return registration ?? null;
}

function guardedRegistrationUpdate(
  registration: ServiceWorkerRegistration,
): Promise<ServiceWorkerRegistration> {
  if (registrationUpdateInFlight) return registrationUpdateInFlight;
  const guardedUpdate = registration.update().finally(() => {
    if (registrationUpdateInFlight === guardedUpdate) registrationUpdateInFlight = null;
  });
  registrationUpdateInFlight = guardedUpdate;
  return registrationUpdateInFlight;
}

async function updateRegistrationWithTimeout(
  registration: ServiceWorkerRegistration,
  signal?: AbortSignal,
): Promise<void> {
  const update = guardedRegistrationUpdate(registration);
  try {
    await waitForShellUpdateResult(update, UPDATE_CHECK_TIMEOUT_MS, signal);
  } catch (error) {
    if (
      registrationUpdateInFlight === update
      && (error instanceof ShellUpdateTimeoutError || error instanceof ShellUpdateAbortedError)
    ) {
      registrationUpdateInFlight = null;
    }
    throw error;
  }
}

async function waitForInstalled(
  worker: ServiceWorker,
  signal: AbortSignal,
): Promise<"installed" | "activated" | "redundant" | "aborted" | "timeout"> {
  if (worker.state === "installed" || worker.state === "activated" || worker.state === "redundant") {
    return worker.state;
  }
  if (signal.aborted) return "aborted";

  return new Promise((resolve) => {
    let timeoutId = 0;
    const cleanup = () => {
      worker.removeEventListener("statechange", handleStateChange);
      signal.removeEventListener("abort", handleAbort);
      window.clearTimeout(timeoutId);
    };
    const finish = (state: "installed" | "activated" | "redundant" | "aborted" | "timeout") => {
      cleanup();
      resolve(state);
    };
    const handleStateChange = () => {
      if (worker.state === "installed" || worker.state === "activated" || worker.state === "redundant") {
        finish(worker.state);
      }
    };
    const handleAbort = () => finish("aborted");
    worker.addEventListener("statechange", handleStateChange);
    signal.addEventListener("abort", handleAbort, { once: true });
    timeoutId = window.setTimeout(() => finish("timeout"), PREPARE_TIMEOUT_MS);
    handleStateChange();
  });
}

async function waitForControllerChange(signal: AbortSignal): Promise<"changed" | "aborted" | "timeout"> {
  if (signal.aborted) return "aborted";
  return new Promise((resolve) => {
    let timeoutId = 0;
    const cleanup = () => {
      navigator.serviceWorker.removeEventListener("controllerchange", handleChange);
      signal.removeEventListener("abort", handleAbort);
      window.clearTimeout(timeoutId);
    };
    const finish = (result: "changed" | "aborted" | "timeout") => {
      cleanup();
      resolve(result);
    };
    const handleChange = () => finish("changed");
    const handleAbort = () => finish("aborted");
    navigator.serviceWorker.addEventListener("controllerchange", handleChange, { once: true });
    signal.addEventListener("abort", handleAbort, { once: true });
    timeoutId = window.setTimeout(() => finish("timeout"), ACTIVATION_TIMEOUT_MS);
  });
}

function startManager(currentVersion: string): void {
  if (managerStarted || !shellUpdateSupported()) return;
  managerStarted = true;

  if (typeof BroadcastChannel !== "undefined") {
    channel = new BroadcastChannel(UPDATE_CHANNEL_NAME);
    channel.addEventListener("message", (event: MessageEvent<UpdateBroadcastMessage>) => {
      const message = event.data;
      if (!message || message.sourceId === sourceId || !message.snapshot) return;
      publish({ ...message.snapshot, currentVersion }, false);
    });
  }

  window.addEventListener("storage", (event) => {
    if (event.key !== DEFER_UNTIL_STORAGE_KEY) return;
    void currentRegistration(currentVersion).then((registration) => {
      if (registration?.waiting) publishWaitingSnapshot(currentVersion);
    });
  });

  const automaticCheck = () => {
    if (document.visibilityState !== "visible" || navigator.onLine === false) return;
    if (Date.now() - lastAutomaticCheckAt < UPDATE_CHECK_THROTTLE_MS) return;
    void currentRegistration(currentVersion)
      .then(async (registration) => {
        const state = classifyShellUpdateRegistration(
          registration,
          Boolean(navigator.serviceWorker.controller),
        );
        if (!registration || state !== "updatable") return;
        lastAutomaticCheckAt = Date.now();
        await updateRegistrationWithTimeout(registration);
      })
      .catch(() => undefined);
  };
  window.addEventListener("online", automaticCheck);
  document.addEventListener("visibilitychange", automaticCheck);

  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (!activationReloadRequested) return;
    activationReloadRequested = false;
  });

  void currentRegistration(currentVersion).then((registration) => {
    if (registration?.waiting) publishWaitingSnapshot(currentVersion);
    automaticCheck();
  }).catch(() => undefined);
}

export function createShellUpdateService(input: CreateShellUpdateServiceInput): ShellServices["updates"] {
  const currentVersion = input.currentVersion || "unknown";
  if (snapshot.currentVersion === "unknown") snapshot = { ...snapshot, currentVersion };
  startManager(currentVersion);

  const check = async (): Promise<ContractResult<UpdateSnapshot>> => {
    if (!shellUpdateSupported()) {
      return failure("CAPABILITY_UNAVAILABLE", "Service workers are unavailable.");
    }
    if (navigator.onLine === false) {
      return failure("NETWORK_UNAVAILABLE", "Update discovery requires a network connection.", true);
    }

    publish({ ...snapshot, state: "checking", currentVersion, mandatory: false });
    try {
      const registration = await currentRegistration(currentVersion);
      const registrationState = classifyShellUpdateRegistration(
        registration,
        Boolean(navigator.serviceWorker.controller),
      );
      if (
        !registration
        || registrationState === "missing"
        || registrationState === "initializing"
        || registrationState === "idle"
      ) {
        return contractSuccess(publish({ state: "idle", currentVersion, mandatory: false }));
      }
      if (registrationState === "waiting") {
        await refreshReleaseMetadata();
        return contractSuccess(publish(waitingSnapshot(currentVersion)));
      }
      if (registrationState === "installing") {
        return contractSuccess(publish({ ...snapshot, state: "downloading", currentVersion, mandatory: false }));
      }
      await updateRegistrationWithTimeout(registration, input.signal);
      const refreshedRegistration = await currentRegistration(currentVersion);
      if (refreshedRegistration?.waiting) {
        await refreshReleaseMetadata();
        return contractSuccess(publish(waitingSnapshot(currentVersion)));
      }
      if (refreshedRegistration?.installing) {
        return contractSuccess(publish({ ...snapshot, state: "downloading", currentVersion, mandatory: false }));
      }
      return contractSuccess(publish({ state: "idle", currentVersion, mandatory: false }));
    } catch (error) {
      const message = errorMessage(error);
      publish({ state: "failed", currentVersion, mandatory: false, errorMessage: message });
      if (error instanceof ShellUpdateAbortedError) return failure("ABORTED", message);
      if (error instanceof ShellUpdateTimeoutError) return failure("TIMEOUT", message, true);
      return failure("SERVICE_UNAVAILABLE", message, true);
    }
  };

  return {
    getSnapshot: () => ({ ...snapshot, currentVersion }),
    check,
    async prepare() {
      if (!shellUpdateSupported()) {
        return failure("CAPABILITY_UNAVAILABLE", "Service workers are unavailable.");
      }
      try {
        let registration = await currentRegistration(currentVersion);
        if (!registration?.waiting && !registration?.installing) {
          const checked = await check();
          if (!checked.ok) return checked;
          registration = await currentRegistration(currentVersion);
        }
        if (registration?.waiting) {
          sessionDeferred = false;
          await refreshReleaseMetadata();
          return contractSuccess(publish({ ...waitingSnapshot(currentVersion), state: "ready" }));
        }
        if (!registration?.installing) {
          return contractSuccess(publish({ state: "idle", currentVersion, mandatory: false }));
        }

        publish({ ...snapshot, state: "downloading", currentVersion, mandatory: false });
        const result = await waitForInstalled(registration.installing, input.signal);
        if (result === "aborted") return failure("ABORTED", "Update preparation was aborted.");
        if (result === "timeout") return failure("TIMEOUT", "Timed out while preparing the update.", true);
        if (result === "redundant") return failure("SERVICE_UNAVAILABLE", "The prepared update became redundant.", true);
        registration = await currentRegistration(currentVersion);
        if (registration?.waiting) await refreshReleaseMetadata();
        return contractSuccess(registration?.waiting
          ? publish({ ...waitingSnapshot(currentVersion), state: "ready" })
          : publish({ state: "idle", currentVersion, mandatory: false }));
      } catch (error) {
        const message = errorMessage(error);
        publish({ state: "failed", currentVersion, mandatory: false, errorMessage: message });
        return failure("SERVICE_UNAVAILABLE", message, true);
      }
    },
    async activate(options) {
      if (!shellUpdateSupported()) {
        return failure("CAPABILITY_UNAVAILABLE", "Service workers are unavailable.");
      }
      const blockingReason = input.getBlockingReason();
      if (blockingReason && !options?.force) return failure("CONFLICT", blockingReason);

      try {
        const registration = await currentRegistration(currentVersion);
        const waiting = registration?.waiting;
        if (!waiting) return failure("NOT_FOUND", "No prepared shell update is ready to activate.");

        sessionDeferred = false;
        try {
          window.localStorage.removeItem(DEFER_UNTIL_STORAGE_KEY);
        } catch {
          // Activation does not depend on advisory deferral storage.
        }
        activationReloadRequested = options?.reload !== false;
        publish({ ...snapshot, state: "activating", currentVersion, mandatory: false });
        const controllerChange = waitForControllerChange(input.signal);
        waiting.postMessage({ type: "SKIP_WAITING" });
        const activation = await controllerChange;
        if (activation === "aborted") return failure("ABORTED", "Update activation was aborted.");
        if (activation === "timeout") {
          activationReloadRequested = false;
          publish({
            state: "failed",
            currentVersion,
            mandatory: false,
            errorMessage: "Timed out waiting for the new service worker to activate.",
          });
          return failure("TIMEOUT", "Timed out waiting for the new service worker to activate.", true);
        }
        if (options?.reload !== false) window.location.reload();
        else publish({ state: "idle", currentVersion, mandatory: false });
        return contractSuccess(undefined);
      } catch (error) {
        activationReloadRequested = false;
        const message = errorMessage(error);
        publish({ state: "failed", currentVersion, mandatory: false, errorMessage: message });
        return failure("SERVICE_UNAVAILABLE", message, true);
      }
    },
    async defer(until) {
      if (until) {
        const parsed = Date.parse(until);
        if (!Number.isFinite(parsed) || parsed <= Date.now()) {
          return failure("INVALID_INPUT", "Update deferral must be a future ISO-8601 timestamp.");
        }
        try {
          window.localStorage.setItem(DEFER_UNTIL_STORAGE_KEY, new Date(parsed).toISOString());
        } catch {
          return failure("CAPABILITY_UNAVAILABLE", "Persistent update deferral storage is unavailable.");
        }
      } else {
        sessionDeferred = true;
      }
      publish({
        ...snapshot,
        state: "available",
        currentVersion,
        availableVersion: snapshot.availableVersion ?? "pending-service-worker",
        mandatory: false,
      });
      return contractSuccess(undefined);
    },
    subscribe(listener) {
      listeners.add(listener);
      const unsubscribe = () => listeners.delete(listener);
      input.signal.addEventListener("abort", unsubscribe, { once: true });
      return unsubscribe;
    },
  };
}
