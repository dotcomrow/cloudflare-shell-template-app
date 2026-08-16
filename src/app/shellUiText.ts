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

export function getShellUiText(languageTag: string | null | undefined): ShellUiText {
  const normalized = normalizeLocale(languageTag);
  const base = normalized.split("-")[0] ?? FALLBACK_LOCALE;
  return (
    SHELL_UI_TEXT_BY_LOCALE[normalized] ??
    SHELL_UI_TEXT_BY_LOCALE[base] ??
    SHELL_UI_TEXT_BY_LOCALE[FALLBACK_LOCALE]
  );
}

export function formatShellUiText(template: string, values: Record<string, string | number>): string {
  let result = template;
  for (const [key, value] of Object.entries(values)) {
    result = result.replaceAll(`{${key}}`, String(value));
  }
  return result;
}
