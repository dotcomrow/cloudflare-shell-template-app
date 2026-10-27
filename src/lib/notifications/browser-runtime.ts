"use client";

export type BrowserNotificationRuntimeState = {
  browser_push: {
    available: boolean;
    permission: NotificationPermission | "unsupported";
    browser_installation_id: string;
    subscription_id: string | null;
    reason: string;
  };
};

export type BrowserNotificationRuntimeApi = {
  getState(): BrowserNotificationRuntimeState;
  ensureRegistered(): Promise<BrowserNotificationRuntimeState>;
  requestPermissionAndRegister(): Promise<BrowserNotificationRuntimeState>;
  subscribe(listener: (state: BrowserNotificationRuntimeState) => void): () => void;
};

let activeBrowserNotificationRuntime: BrowserNotificationRuntimeApi | null = null;

export function installBrowserNotificationRuntime(
  api: BrowserNotificationRuntimeApi,
): () => void {
  activeBrowserNotificationRuntime = api;
  return () => {
    if (activeBrowserNotificationRuntime === api) {
      activeBrowserNotificationRuntime = null;
    }
  };
}

export function getBrowserNotificationRuntime(): BrowserNotificationRuntimeApi | null {
  return activeBrowserNotificationRuntime;
}
