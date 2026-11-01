"use client";

import {
  contractFailure,
  contractSuccess,
} from "@dotcomrow/shell-contract";
import type {
  ContractResult,
  ToastAction,
  ToastDismissReason,
  ToastInput,
  ToastService,
  ToastShowOptions,
  ToastSnapshot,
  ToastTone,
  ToastUpdateInput,
} from "@dotcomrow/shell-contract";

const MAX_GLOBAL_TOASTS = 5;
const MAX_OWNER_TOASTS = 3;
const MAX_ACTIONS = 3;
const MAX_SUBJECT_LENGTH = 120;
const MAX_BODY_LENGTH = 1000;
const MAX_ACTION_ID_LENGTH = 64;
const MAX_ACTION_LABEL_LENGTH = 80;
const MAX_ICON_URL_LENGTH = 2048;
const MAX_IMAGE_URL_LENGTH = 2048;
const MAX_IMAGE_ALT_LENGTH = 200;
const MIN_DURATION_MS = 1000;
const MAX_DURATION_MS = 60_000;

const DEFAULT_DURATION_MS: Record<ToastTone, number> = {
  neutral: 5000,
  info: 6000,
  success: 5000,
  warning: 8000,
  error: 10_000,
};

const tones = new Set<ToastTone>(["neutral", "info", "success", "warning", "error"]);
const actionAppearances = new Set(["default", "primary", "danger"]);
const ariaLiveValues = new Set(["off", "polite", "assertive"]);

type StoredToast = {
  ownerId: string;
  snapshot: ToastSnapshot;
  onAction?: ToastShowOptions["onAction"];
  removeActionAbortListener?: () => void;
};

type CreateShellToastServiceInput = {
  ownerId: string;
  signal: AbortSignal;
};

class ToastInputError extends Error {}

const storedToasts = new Map<string, StoredToast>();
const hostListeners = new Set<(toasts: ToastSnapshot[]) => void>();
const ownerListeners = new Map<string, Set<(toasts: ToastSnapshot[]) => void>>();

function cloneAction(action: ToastAction): ToastAction {
  return { ...action };
}

function cloneSnapshot(snapshot: ToastSnapshot): ToastSnapshot {
  return { ...snapshot, actions: snapshot.actions.map(cloneAction) };
}

function allSnapshots(): ToastSnapshot[] {
  return Array.from(storedToasts.values())
    .map(({ snapshot }) => cloneSnapshot(snapshot))
    .sort((left, right) => left.createdAt.localeCompare(right.createdAt));
}

function snapshotsForOwner(ownerId: string): ToastSnapshot[] {
  return Array.from(storedToasts.values())
    .filter((toast) => toast.ownerId === ownerId)
    .map(({ snapshot }) => cloneSnapshot(snapshot))
    .sort((left, right) => left.createdAt.localeCompare(right.createdAt));
}

function notify(ownerId: string): void {
  const all = allSnapshots();
  hostListeners.forEach((listener) => listener(all));
  const owned = snapshotsForOwner(ownerId);
  ownerListeners.get(ownerId)?.forEach((listener) => listener(owned));
}

function normalizeText(value: unknown, name: string, maximum: number, required: boolean): string | undefined {
  if (value === undefined && !required) return undefined;
  if (typeof value !== "string") throw new ToastInputError(`${name} must be a string.`);
  const normalized = value.trim();
  if (required && !normalized) throw new ToastInputError(`${name} must not be empty.`);
  if (normalized.length > maximum) throw new ToastInputError(`${name} must be ${maximum} characters or fewer.`);
  return normalized || undefined;
}

function normalizeTone(value: unknown): ToastTone {
  if (value === undefined) return "neutral";
  if (typeof value !== "string" || !tones.has(value as ToastTone)) {
    throw new ToastInputError("tone must be neutral, info, success, warning, or error.");
  }
  return value as ToastTone;
}

function normalizeActions(value: unknown): ToastAction[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > MAX_ACTIONS) {
    throw new ToastInputError(`actions must contain at most ${MAX_ACTIONS} entries.`);
  }
  const seen = new Set<string>();
  return value.map((candidate) => {
    if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) {
      throw new ToastInputError("Each toast action must be an object.");
    }
    const action = candidate as ToastAction;
    const id = normalizeText(action.id, "action id", MAX_ACTION_ID_LENGTH, true) as string;
    const label = normalizeText(action.label, "action label", MAX_ACTION_LABEL_LENGTH, true) as string;
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(id)) {
      throw new ToastInputError("action id must use letters, numbers, dots, underscores, or hyphens.");
    }
    if (seen.has(id)) throw new ToastInputError(`Duplicate toast action id: ${id}.`);
    seen.add(id);
    const appearance = action.appearance ?? "default";
    if (!actionAppearances.has(appearance)) throw new ToastInputError("Unknown toast action appearance.");
    return {
      id,
      label,
      appearance,
      ...(action.disabled === true ? { disabled: true } : {}),
      ...(action.dismissOnSelect === false ? { dismissOnSelect: false } : {}),
    };
  });
}

function normalizeDuration(value: unknown, tone: ToastTone, persistent: boolean): number {
  if (persistent) return 0;
  if (value === undefined) return DEFAULT_DURATION_MS[tone];
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new ToastInputError("durationMs must be a finite number.");
  }
  return Math.min(MAX_DURATION_MS, Math.max(MIN_DURATION_MS, Math.floor(value)));
}

function normalizeAriaLive(value: unknown, tone: ToastTone): ToastSnapshot["ariaLive"] {
  if (value === undefined) return tone === "error" ? "assertive" : "polite";
  if (typeof value !== "string" || !ariaLiveValues.has(value)) {
    throw new ToastInputError("ariaLive must be off, polite, or assertive.");
  }
  return value as ToastSnapshot["ariaLive"];
}

function normalizeDedupeKey(value: unknown): string | undefined {
  return normalizeText(value, "dedupeKey", 128, false);
}

function normalizeImageUrl(value: unknown): string | undefined {
  const candidate = normalizeText(value, "imageUrl", MAX_IMAGE_URL_LENGTH, false);
  if (!candidate) return undefined;
  try {
    const parsed = new URL(candidate, window.location.origin);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      throw new ToastInputError("imageUrl must use http or https.");
    }
    return parsed.href;
  } catch (error) {
    if (error instanceof ToastInputError) throw error;
    throw new ToastInputError("imageUrl must be a valid URL.");
  }
}

function normalizeIconUrl(value: unknown): string | undefined {
  const candidate = normalizeText(value, "iconUrl", MAX_ICON_URL_LENGTH, false);
  if (!candidate) return undefined;
  try {
    const parsed = new URL(candidate, window.location.origin);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      throw new ToastInputError("iconUrl must use http or https.");
    }
    return parsed.href;
  } catch (error) {
    if (error instanceof ToastInputError) throw error;
    throw new ToastInputError("iconUrl must be a valid URL.");
  }
}

function removeToast(id: string, reason: ToastDismissReason): boolean {
  const stored = storedToasts.get(id);
  if (!stored) return false;
  stored.removeActionAbortListener?.();
  storedToasts.delete(id);
  notify(stored.ownerId);
  void reason;
  return true;
}

function oldestEvictable(ownerId?: string): StoredToast | undefined {
  return Array.from(storedToasts.values())
    .filter((toast) => (!ownerId || toast.ownerId === ownerId) && !toast.snapshot.persistent)
    .sort((left, right) => left.snapshot.createdAt.localeCompare(right.snapshot.createdAt))[0];
}

function ensureCapacity(ownerId: string): ContractResult<void> {
  const ownerCount = Array.from(storedToasts.values()).filter((toast) => toast.ownerId === ownerId).length;
  if (ownerCount >= MAX_OWNER_TOASTS) {
    const candidate = oldestEvictable(ownerId);
    if (!candidate) {
      return contractFailure({
        code: "QUOTA_EXCEEDED",
        message: `A module may display at most ${MAX_OWNER_TOASTS} persistent toasts.`,
        retryable: false,
      });
    }
    removeToast(candidate.snapshot.id, "evicted");
  }
  if (storedToasts.size >= MAX_GLOBAL_TOASTS) {
    const candidate = oldestEvictable();
    if (!candidate) {
      return contractFailure({
        code: "QUOTA_EXCEEDED",
        message: `The shell may display at most ${MAX_GLOBAL_TOASTS} persistent toasts.`,
        retryable: false,
      });
    }
    removeToast(candidate.snapshot.id, "evicted");
  }
  return contractSuccess(undefined);
}

function createId(): string {
  return typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `toast-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function installActionAbort(stored: StoredToast, signal: AbortSignal | undefined): void {
  stored.removeActionAbortListener?.();
  stored.removeActionAbortListener = undefined;
  if (!signal) return;
  const dismiss = () => removeToast(stored.snapshot.id, "owner-unmounted");
  signal.addEventListener("abort", dismiss, { once: true });
  stored.removeActionAbortListener = () => signal.removeEventListener("abort", dismiss);
}

function normalizedSnapshot(input: ToastInput, existing?: ToastSnapshot): ToastSnapshot {
  const tone = normalizeTone(input.tone);
  const persistent = input.persistent === true;
  const body = normalizeText(input.body, "body", MAX_BODY_LENGTH, false);
  const iconUrl = normalizeIconUrl(input.iconUrl);
  const imageUrl = normalizeImageUrl(input.imageUrl);
  const imageAlt = normalizeText(input.imageAlt, "imageAlt", MAX_IMAGE_ALT_LENGTH, false);
  const dedupeKey = normalizeDedupeKey(input.dedupeKey);
  const now = new Date().toISOString();
  return {
    id: existing?.id ?? createId(),
    tone,
    subject: normalizeText(input.subject, "subject", MAX_SUBJECT_LENGTH, true) as string,
    ...(body ? { body } : {}),
    ...(iconUrl ? { iconUrl } : {}),
    ...(imageUrl ? { imageUrl } : {}),
    ...(imageAlt ? { imageAlt } : {}),
    actions: normalizeActions(input.actions),
    durationMs: normalizeDuration(input.durationMs, tone, persistent),
    persistent,
    ...(dedupeKey ? { dedupeKey } : {}),
    ariaLive: normalizeAriaLive(input.ariaLive, tone),
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  };
}

function updatedSnapshot(existing: ToastSnapshot, input: ToastUpdateInput): ToastSnapshot {
  const tone = input.tone === undefined ? existing.tone : normalizeTone(input.tone);
  const persistent = input.persistent ?? existing.persistent;
  const body = input.body === undefined
    ? existing.body
    : normalizeText(input.body, "body", MAX_BODY_LENGTH, false);
  const iconUrl = input.iconUrl === undefined ? existing.iconUrl : normalizeIconUrl(input.iconUrl);
  const imageUrl = input.imageUrl === undefined ? existing.imageUrl : normalizeImageUrl(input.imageUrl);
  const imageAlt = input.imageAlt === undefined
    ? existing.imageAlt
    : normalizeText(input.imageAlt, "imageAlt", MAX_IMAGE_ALT_LENGTH, false);
  const snapshot: ToastSnapshot = {
    ...existing,
    tone,
    ...(input.subject === undefined ? {} : {
      subject: normalizeText(input.subject, "subject", MAX_SUBJECT_LENGTH, true) as string,
    }),
    ...(input.actions === undefined ? {} : { actions: normalizeActions(input.actions) }),
    durationMs: input.durationMs === undefined && input.persistent === undefined
      ? existing.durationMs
      : normalizeDuration(input.durationMs, tone, persistent),
    persistent,
    ariaLive: input.ariaLive === undefined ? existing.ariaLive : normalizeAriaLive(input.ariaLive, tone),
    updatedAt: new Date().toISOString(),
  };
  if (body) snapshot.body = body;
  else delete snapshot.body;
  if (iconUrl) snapshot.iconUrl = iconUrl;
  else delete snapshot.iconUrl;
  if (imageUrl) snapshot.imageUrl = imageUrl;
  else delete snapshot.imageUrl;
  if (imageAlt) snapshot.imageAlt = imageAlt;
  else delete snapshot.imageAlt;
  return snapshot;
}

export function createShellToastService(input: CreateShellToastServiceInput): ToastService {
  const ownerId = input.ownerId.trim();
  const clearOwner = (reason: ToastDismissReason): number => {
    const ids = Array.from(storedToasts.values())
      .filter((toast) => toast.ownerId === ownerId)
      .map((toast) => toast.snapshot.id);
    ids.forEach((id) => removeToast(id, reason));
    return ids.length;
  };
  input.signal.addEventListener("abort", () => clearOwner("owner-unmounted"), { once: true });

  return {
    getSnapshot: () => snapshotsForOwner(ownerId),
    async show(toastInput, options) {
      if (input.signal.aborted || options?.signal?.aborted) {
        return contractFailure({
          code: "ABORTED",
          message: "The toast owner is no longer active.",
          retryable: false,
          ...(options?.correlationId ? { correlationId: options.correlationId } : {}),
        });
      }
      try {
        const dedupeKey = normalizeDedupeKey(toastInput.dedupeKey);
        const existing = dedupeKey
          ? Array.from(storedToasts.values()).find((toast) => (
            toast.ownerId === ownerId && toast.snapshot.dedupeKey === dedupeKey
          ))
          : undefined;
        const snapshot = normalizedSnapshot(toastInput, existing?.snapshot);
        if (!existing) {
          const capacity = ensureCapacity(ownerId);
          if (!capacity.ok) return capacity;
        }
        const stored: StoredToast = existing ?? { ownerId, snapshot };
        stored.snapshot = snapshot;
        stored.onAction = options?.onAction;
        storedToasts.set(snapshot.id, stored);
        installActionAbort(stored, options?.signal);
        notify(ownerId);
        return contractSuccess(cloneSnapshot(snapshot), options?.correlationId);
      } catch (error) {
        return contractFailure({
          code: "INVALID_INPUT",
          message: error instanceof Error ? error.message : String(error),
          retryable: false,
          ...(options?.correlationId ? { correlationId: options.correlationId } : {}),
        });
      }
    },
    async update(id, updateInput) {
      if (input.signal.aborted) {
        return contractFailure({ code: "ABORTED", message: "The toast owner is no longer active.", retryable: false });
      }
      const stored = storedToasts.get(id);
      if (!stored || stored.ownerId !== ownerId) {
        return contractFailure({ code: "NOT_FOUND", message: "Toast was not found.", retryable: false });
      }
      try {
        stored.snapshot = updatedSnapshot(stored.snapshot, updateInput);
        notify(ownerId);
        return contractSuccess(cloneSnapshot(stored.snapshot));
      } catch (error) {
        return contractFailure({
          code: "INVALID_INPUT",
          message: error instanceof Error ? error.message : String(error),
          retryable: false,
        });
      }
    },
    async dismiss(id) {
      const stored = storedToasts.get(id);
      if (!stored || stored.ownerId !== ownerId) {
        return contractFailure({ code: "NOT_FOUND", message: "Toast was not found.", retryable: false });
      }
      removeToast(id, "api");
      return contractSuccess(undefined);
    },
    async clear() {
      return contractSuccess(clearOwner("cleared"));
    },
    subscribe(listener) {
      const listeners = ownerListeners.get(ownerId) ?? new Set();
      listeners.add(listener);
      ownerListeners.set(ownerId, listeners);
      const unsubscribe = () => {
        listeners.delete(listener);
        if (listeners.size === 0) ownerListeners.delete(ownerId);
      };
      input.signal.addEventListener("abort", unsubscribe, { once: true });
      queueMicrotask(() => {
        if (!input.signal.aborted && listeners.has(listener)) listener(snapshotsForOwner(ownerId));
      });
      return unsubscribe;
    },
  };
}

export function getShellToastSnapshots(): ToastSnapshot[] {
  return allSnapshots();
}

export function subscribeToShellToastHost(listener: (toasts: ToastSnapshot[]) => void): () => void {
  hostListeners.add(listener);
  let active = true;
  queueMicrotask(() => {
    if (active && hostListeners.has(listener)) listener(allSnapshots());
  });
  return () => {
    active = false;
    hostListeners.delete(listener);
  };
}

export function dismissShellToast(id: string, reason: ToastDismissReason = "api"): void {
  removeToast(id, reason);
}

export async function selectShellToastAction(toastId: string, actionId: string): Promise<void> {
  const stored = storedToasts.get(toastId);
  const action = stored?.snapshot.actions.find((candidate) => candidate.id === actionId);
  if (!stored || !action || action.disabled) return;
  const event = { toast: cloneSnapshot(stored.snapshot), actionId };
  if (action.dismissOnSelect !== false) removeToast(toastId, "action");
  try {
    await stored.onAction?.(event);
  } catch (error) {
    console.error("[suncoast-shell] toast action failed", error);
  }
}
