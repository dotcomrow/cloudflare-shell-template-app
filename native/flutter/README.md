# Shared Flutter shell

The `suncoast_flutter_shell` package owns sign-in and session exchange, the
shared GraphQL WebSocket, navigation, Directus configuration, and the default
theme. The module service contract and shared UI controls are under `packages/`.

An application passes its own profile and feature registry to
`runSuncoastApp`. Feature packages use the shared service contract and can
provide their own layouts and theme. The shell library has no application
entry point or platform launcher.

[Suncoast Internal](../apps/internal/README.md) owns its Flutter application,
platform projects, and features in `native/apps/internal`. Its store and web
builds consume this package from the shared checkout. App-specific code belongs
in the app project. The shared package is tested independently.

Run `flutter pub get --enforce-lockfile`, `flutter analyze`, and `flutter test`
from this directory using Flutter 3.50.3.
