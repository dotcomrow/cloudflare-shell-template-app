"use client";

export type BrowserNotificationRuntimeState = {
  browser_push: {
    available: boolean;
    permission: NotificationPermission | "unsupported";
    browser_installation_id: string;
    subscription_id: string | null;
    reason: string;
    routine_notifications_enabled: boolean;
    email_validation_id: string | null;
    email_validation_status: "pending" | "validated" | "failed" | "expired" | null;
  };
};

export type BrowserNotificationEnrollmentState = {
  email: string;
  emailValidationId: string | null;
  emailValidationStatus: "pending" | "validated" | "failed" | "expired" | null;
  routineNotificationsEnabled: boolean;
};

export type BrowserNotificationRuntimeApi = {
  getState(): BrowserNotificationRuntimeState;
  getEnrollment(): BrowserNotificationEnrollmentState;
  ensureRegistered(): Promise<BrowserNotificationRuntimeState>;
  requestPermissionAndRegister(): Promise<BrowserNotificationRuntimeState>;
  enroll(input: { email: string; tags?: string[] }): Promise<BrowserNotificationRuntimeState>;
  setRoutineNotificationsEnabled(enabled: boolean): Promise<BrowserNotificationRuntimeState>;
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
