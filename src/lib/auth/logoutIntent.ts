// Keep the existing key so an already-signed-out tab keeps its intent after a shell update.
const INTERACTIVE_LOGOUT_MARKER_KEY = "suncoast.force_login.access_denied_terminal";

export function markInteractiveLogout(): void {
  if (typeof window === "undefined") {
    return;
  }
  try {
    window.sessionStorage.setItem(INTERACTIVE_LOGOUT_MARKER_KEY, "1");
  } catch {
    // Ignore storage write errors.
  }
}

export function hasInteractiveLogoutMarker(): boolean {
  if (typeof window === "undefined") {
    return false;
  }
  try {
    return Boolean(window.sessionStorage.getItem(INTERACTIVE_LOGOUT_MARKER_KEY));
  } catch {
    return false;
  }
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
