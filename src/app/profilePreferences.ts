export function shouldShowProfilePreferences(
  isAuthenticated: boolean,
  profilePreferencesEnabled: boolean,
): boolean {
  return isAuthenticated && profilePreferencesEnabled;
}
