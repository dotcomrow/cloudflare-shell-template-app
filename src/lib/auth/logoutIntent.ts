import type { AuthRuntimeConfig } from "./types";

const INTERACTIVE_LOGOUT_MARKER_KEY = "suncoast.force_login.access_denied_terminal";

type InteractiveLogoutMarker = {
  url: string;
  ts: number;
};

export function normalizeInteractiveLogoutUrl(value: string): string {
  const source = value.trim();
  if (!source) {
    return "";
  }
  if (typeof window === "undefined") {
    return source;
  }
  try {
    const parsed = new URL(source, window.location.origin);
    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    return source;
  }
}

export function resolvePostLogoutReturnUrl(config: AuthRuntimeConfig, overrideValue?: string): string {
  const source = overrideValue?.trim() || config.postLogoutRedirectUri?.trim();
  if (typeof window === "undefined") {
    return source || "/";
  }
  try {
    return new URL(source || "/", window.location.origin).toString();
  } catch {
    return source || new URL("/", window.location.origin).toString();
  }
}

export function markInteractiveLogout(url: string): void {
  if (typeof window === "undefined") {
    return;
  }
  const marker: InteractiveLogoutMarker = {
    url: normalizeInteractiveLogoutUrl(url),
    ts: Date.now(),
  };
  try {
    window.sessionStorage.setItem(INTERACTIVE_LOGOUT_MARKER_KEY, JSON.stringify(marker));
  } catch {
    // Ignore storage write errors.
  }
}

export function hasInteractiveLogoutMarker(url: string): boolean {
  if (typeof window === "undefined") {
    return false;
  }
  try {
    const raw = window.sessionStorage.getItem(INTERACTIVE_LOGOUT_MARKER_KEY) ?? "";
    if (!raw) {
      return false;
    }
    const parsed = JSON.parse(raw) as Partial<InteractiveLogoutMarker> | null;
    return Boolean(
      parsed &&
      typeof parsed.url === "string" &&
      parsed.url.trim() === normalizeInteractiveLogoutUrl(url),
    );
  } catch {
    return false;
  }
}

export function consumeInteractiveLogoutMarker(url: string): boolean {
  if (!hasInteractiveLogoutMarker(url)) {
    return false;
  }
  clearInteractiveLogoutMarker();
  return true;
}

export function clearInteractiveLogoutMarker(): void {
  if (typeof window === "undefined") {
    return;
  }
  try {
    window.sessionStorage.removeItem(INTERACTIVE_LOGOUT_MARKER_KEY);
  } catch {
    // Ignore storage write errors.
  }
}
