export type ShellUiText = {
  dockDescription: string;
  dockToggleExpand: string;
  dockToggleCollapse: string;
  dockNotificationsNone: string;
  dockNotificationsCount: string;
  notificationsEnableLabel: string;
  notificationsReadyLabel: string;
  notificationsPanelLabel: string;
  notificationsPanelHeading: string;
  notificationsPermissionText: string;
  notificationsPrivacyText: string;
  notificationsReadyText: string;
  notificationsDisabledText: string;
  notificationsBlockedText: string;
  notificationsUnsupportedText: string;
  notificationsAuthRequiredText: string;
  notificationsErrorText: string;
  notificationsPersistentLabel: string;
  notificationsPersistentAccountText: string;
  notificationsPersistentNameLabel: string;
  notificationsPersistentNamePlaceholder: string;
  notificationsSaveLinkAction: string;
  notificationsSavingAction: string;
  notificationsDisableAction: string;
  notificationsDisablingAction: string;
  notificationsEnableAction: string;
  notificationsEnablingAction: string;
  notificationsLaterAction: string;
  authMenuLabel: string;
  authGuestLabel: string;
  authProfileLabel: string;
  authNotSignedIn: string;
  authSignedInAs: string;
  authUnknownUser: string;
  authSignIn: string;
  authSigningIn: string;
  authProfile: string;
  authPreferences: string;
  authSignOut: string;
  themeToggleOpen: string;
  themeToggleClose: string;
  themePanelLabel: string;
  themePanelClose: string;
  themeSelectLabel: string;
  themeOptionAuto: string;
  themeOptionLight: string;
  themeOptionDark: string;
  themeHelpText: string;
  themeMissingVariantsHint: string;
};

export type ShellUiTextOverrides = Record<string, unknown>;

const FALLBACK_LOCALE = "en";

const SHELL_UI_TEXT_BY_LOCALE: Record<string, ShellUiText> = {
  en: {
    dockDescription: "Open quick tools from the dock.",
    dockToggleExpand: "Expand widget dock",
    dockToggleCollapse: "Collapse widget dock",
    dockNotificationsNone: "No notifications",
    dockNotificationsCount: "{count} notifications",
    notificationsEnableLabel: "Manage browser notifications",
    notificationsReadyLabel: "Browser notifications are enabled",
    notificationsPanelLabel: "Browser notification settings",
    notificationsPanelHeading: "Browser notifications",
    notificationsPermissionText:
      "This site can send browser notifications for important updates, reminders, and activity that may need your attention.",
    notificationsPrivacyText:
      "This stores a browser subscription for this device. You can turn notifications off later in your browser site settings.",
    notificationsReadyText:
      "Browser notifications are enabled for this device.",
    notificationsDisabledText:
      "Browser notifications are disabled for this device.",
    notificationsBlockedText:
      "Browser notifications are blocked for this site. Update the browser site permission if you want to receive updates here.",
    notificationsUnsupportedText:
      "This browser does not support Web Push notifications for this site.",
    notificationsAuthRequiredText:
      "Enable browser notifications to receive updates on this device.",
    notificationsErrorText:
      "Browser alerts are not connected yet.",
    notificationsPersistentLabel: "Persistent browser link",
    notificationsPersistentAccountText: "Linked as {user}",
    notificationsPersistentNameLabel: "Link name",
    notificationsPersistentNamePlaceholder: "Browser name",
    notificationsSaveLinkAction: "Save",
    notificationsSavingAction: "Saving...",
    notificationsDisableAction: "Disable",
    notificationsDisablingAction: "Disabling...",
    notificationsEnableAction: "Enable alerts",
    notificationsEnablingAction: "Enabling...",
    notificationsLaterAction: "Later",
    authMenuLabel: "Account",
    authGuestLabel: "Open account menu",
    authProfileLabel: "Open profile menu",
    authNotSignedIn: "Not signed in",
    authSignedInAs: "Signed in as {user}",
    authUnknownUser: "user",
    authSignIn: "Sign in",
    authSigningIn: "Signing in...",
    authProfile: "Profile",
    authPreferences: "Preferences",
    authSignOut: "Sign out",
    themeToggleOpen: "Open theme settings",
    themeToggleClose: "Close theme settings",
    themePanelLabel: "Theme",
    themePanelClose: "Close",
    themeSelectLabel: "Theme mode",
    themeOptionAuto: "Auto (System)",
    themeOptionLight: "Light",
    themeOptionDark: "Dark",
    themeHelpText: "Choose how this page should display light and dark theme variants.",
    themeMissingVariantsHint: "Theme package missing light/dark variants.",
  },
};

const SHELL_UI_TEXT_NESTED_PATHS: Partial<Record<keyof ShellUiText, string>> = {
  dockDescription: "dock.description",
  dockToggleExpand: "dock.toggleExpand",
  dockToggleCollapse: "dock.toggleCollapse",
  dockNotificationsNone: "dock.notificationsNone",
  dockNotificationsCount: "dock.notificationsCount",
  notificationsEnableLabel: "notifications.enableLabel",
  notificationsReadyLabel: "notifications.readyLabel",
  notificationsPanelLabel: "notifications.panelLabel",
  notificationsPanelHeading: "notifications.panelHeading",
  notificationsPermissionText: "notifications.permissionText",
  notificationsPrivacyText: "notifications.privacyText",
  notificationsReadyText: "notifications.readyText",
  notificationsDisabledText: "notifications.disabledText",
  notificationsBlockedText: "notifications.blockedText",
  notificationsUnsupportedText: "notifications.unsupportedText",
  notificationsAuthRequiredText: "notifications.authRequiredText",
  notificationsErrorText: "notifications.errorText",
  notificationsPersistentLabel: "notifications.persistentLabel",
  notificationsPersistentAccountText: "notifications.persistentAccountText",
  notificationsPersistentNameLabel: "notifications.persistentNameLabel",
  notificationsPersistentNamePlaceholder: "notifications.persistentNamePlaceholder",
  notificationsSaveLinkAction: "notifications.saveLinkAction",
  notificationsSavingAction: "notifications.savingAction",
  notificationsDisableAction: "notifications.disableAction",
  notificationsDisablingAction: "notifications.disablingAction",
  notificationsEnableAction: "notifications.enableAction",
  notificationsEnablingAction: "notifications.enablingAction",
  notificationsLaterAction: "notifications.laterAction",
  authMenuLabel: "auth.menuLabel",
  authGuestLabel: "auth.guestLabel",
  authProfileLabel: "auth.profileLabel",
  authNotSignedIn: "auth.notSignedIn",
  authSignedInAs: "auth.signedInAs",
  authUnknownUser: "auth.unknownUser",
  authSignIn: "auth.signIn",
  authSigningIn: "auth.signingIn",
  authProfile: "auth.profile",
  authPreferences: "auth.preferences",
  authSignOut: "auth.signOut",
  themeToggleOpen: "theme.toggleOpen",
  themeToggleClose: "theme.toggleClose",
  themePanelLabel: "theme.panelLabel",
  themePanelClose: "theme.panelClose",
  themeSelectLabel: "theme.selectLabel",
  themeOptionAuto: "theme.optionAuto",
  themeOptionLight: "theme.optionLight",
  themeOptionDark: "theme.optionDark",
  themeHelpText: "theme.helpText",
  themeMissingVariantsHint: "theme.missingVariantsHint",
};

function normalizeLocale(value: string | null | undefined): string {
  if (!value) {
    return FALLBACK_LOCALE;
  }
  return value.trim().toLowerCase().replaceAll("_", "-");
}

export function getBrowserLanguageTag(): string {
  if (typeof navigator === "undefined") {
    return FALLBACK_LOCALE;
  }
  const fromLanguages =
    Array.isArray(navigator.languages) && navigator.languages.length > 0
      ? navigator.languages[0]
      : null;
  return normalizeLocale(fromLanguages ?? navigator.language ?? FALLBACK_LOCALE);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function textValue(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value : undefined;
}

function nestedValue(source: Record<string, unknown>, path: string): unknown {
  let current: unknown = source;
  for (const segment of path.split(".")) {
    if (!isRecord(current)) {
      return undefined;
    }
    current = current[segment];
  }
  return current;
}

export function normalizeShellUiTextOverrides(overrides: unknown): Partial<ShellUiText> {
  if (!isRecord(overrides)) {
    return {};
  }

  const result: Partial<ShellUiText> = {};
  const fallbackText = SHELL_UI_TEXT_BY_LOCALE[FALLBACK_LOCALE];
  for (const key of Object.keys(fallbackText) as Array<keyof ShellUiText>) {
    const nestedPath = SHELL_UI_TEXT_NESTED_PATHS[key];
    const value = textValue(overrides[key])
      ?? (nestedPath ? textValue(nestedValue(overrides, nestedPath)) : undefined);
    if (value) {
      result[key] = value;
    }
  }
  return result;
}

export function mergeShellUiText(base: ShellUiText, overrides: unknown): ShellUiText {
  return {
    ...base,
    ...normalizeShellUiTextOverrides(overrides),
  };
}

export function getShellUiText(
  languageTag: string | null | undefined,
  overrides?: unknown,
): ShellUiText {
  const normalized = normalizeLocale(languageTag);
  const base = normalized.split("-")[0] ?? FALLBACK_LOCALE;
  const uiText = (
    SHELL_UI_TEXT_BY_LOCALE[normalized] ??
    SHELL_UI_TEXT_BY_LOCALE[base] ??
    SHELL_UI_TEXT_BY_LOCALE[FALLBACK_LOCALE]
  );
  return mergeShellUiText(uiText, overrides);
}

export function formatShellUiText(template: string, values: Record<string, string | number>): string {
  let result = template;
  for (const [key, value] of Object.entries(values)) {
    result = result.replaceAll(`{${key}}`, String(value));
  }
  return result;
}
