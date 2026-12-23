import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const fixture = process.argv[2];
if (fixture !== ".flutter-shell-smoke") throw new Error("Use the generated shell smoke project.");
const spec = readFileSync("native/flutter/pubspec.yaml", "utf8");
const overrides = spec.match(/^dependency_overrides:\n(?:[ \t].*\n)+/m)?.[0] ?? "";

writeFileSync(join(fixture, "pubspec.yaml"), `name: shell_smoke
publish_to: none
version: 0.1.0+1
environment:
  sdk: ^3.14.3
dependencies:
  flutter:
    sdk: flutter
  suncoast_flutter_shell:
    path: ../native/flutter
  suncoast_device_io:
    path: ../native/flutter/packages/suncoast_device_io
${overrides}
flutter:
  uses-material-design: true
`);
writeFileSync(join(fixture, "lib", "main.dart"), `import 'package:suncoast_device_io/suncoast_device_io.dart';
import 'package:suncoast_flutter_shell/suncoast_flutter_shell.dart';

void main() {
  runSuncoastApp(
    profile: const NativeProfile(
      displayName: 'Shell compatibility',
      appSlug: 'shell-smoke',
      host: 'app.example.test',
      gatewayHost: 'login.example.test',
      webCallbackPath: '/flutter/',
    ),
    modules: const {},
    deviceIntegrations: platformDeviceIntegrations(),
  );
}
`);
