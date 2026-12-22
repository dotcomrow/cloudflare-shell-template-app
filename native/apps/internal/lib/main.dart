import 'package:suncoast_flutter_shell/suncoast_flutter_shell.dart';

import 'compiled_modules.dart';

const internalProfile = NativeProfile(
  displayName: String.fromEnvironment(
    'SUNCOAST_DISPLAY_NAME',
    defaultValue: 'Suncoast Internal Preview',
  ),
  appSlug: String.fromEnvironment(
    'SUNCOAST_APP_SLUG',
    defaultValue: 'internal-preview',
  ),
  host: String.fromEnvironment(
    'SUNCOAST_APP_HOST',
    defaultValue: 'internal-preview.suncoast.systems',
  ),
  gatewayHost: String.fromEnvironment(
    'SUNCOAST_GATEWAY_HOST',
    defaultValue: 'login-internal.suncoast.systems',
  ),
  webCallbackPath: '/flutter/',
);

Future<void> main() =>
    runSuncoastApp(profile: internalProfile, modules: internalModules);
