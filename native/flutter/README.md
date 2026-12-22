# Shared Flutter shell

The `suncoast_flutter_shell` package owns sign-in and session exchange, the
shared GraphQL WebSocket, navigation, Directus configuration, and the default
theme. The module service contract and shared UI controls are under `packages/`.

An application passes its own profile and feature registry to
`runSuncoastApp`. Feature packages use the shared service contract and can
provide their own layouts and theme. The shell library has no application
entry point or platform launcher.

Each managed app owns its Flutter application, profiles, and platform projects
in its app repository. At build time, the reviewed app project is staged
alongside `native/flutter` so both use the same shared package. The shared
compatibility workflow builds a generic consumer on all supported platforms.

Run `flutter pub get --enforce-lockfile`, `flutter analyze`, and `flutter test`
from this directory using Flutter 3.50.3.
