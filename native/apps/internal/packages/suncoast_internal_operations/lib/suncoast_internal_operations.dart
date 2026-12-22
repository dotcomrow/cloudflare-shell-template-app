import 'package:suncoast_module_contract/suncoast_module_contract.dart';

abstract final class InternalCommands {
  static const deploy = PlatformCommand(
    'platform.app.deploy',
    'internal.platform.app-deployment.queue',
    attempts: 3,
    queueTimeout: Duration(minutes: 10),
    moduleKey: 'internal.apps',
    resourceKind: 'platform.app',
  );

  static const androidRelease = PlatformCommand(
    'platform.app.android-release',
    'internal.platform.app-android-release',
    attempts: 1,
    queueTimeout: Duration(minutes: 5),
    moduleKey: 'internal.apps',
    resourceKind: 'platform.app',
  );

  static const runtimeCanary = PlatformCommand(
    'platform.runtime-canary.run',
    'internal.platform.runtime-canary.run',
    attempts: 1,
    queueTimeout: Duration(minutes: 5),
    moduleKey: 'internal.runtime',
    resourceKind: 'platform.runtime-canary',
  );

  static const registryInventory = PlatformCommand(
    'platform.registry.inventory.read',
    'internal.platform.registry.inventory.read',
    attempts: 1,
    queueTimeout: Duration(minutes: 1),
    moduleKey: 'internal.registry',
    resourceKind: 'platform.registry',
  );

  static const registryDetail = PlatformCommand(
    'platform.registry.detail.read',
    'internal.platform.registry.detail.read',
    attempts: 1,
    queueTimeout: Duration(minutes: 1),
    moduleKey: 'internal.registry',
    resourceKind: 'platform.registry',
  );

  static const registryPreviewInventory = PlatformCommand(
    'platform.registry.preview.inventory.read',
    'internal.platform.registry.preview.inventory.read',
    attempts: 1,
    queueTimeout: Duration(minutes: 1),
    moduleKey: 'internal.registry',
    resourceKind: 'platform.registry',
  );

  static const registryPreviewDetail = PlatformCommand(
    'platform.registry.preview.detail.read',
    'internal.platform.registry.preview.detail.read',
    attempts: 1,
    queueTimeout: Duration(minutes: 1),
    moduleKey: 'internal.registry',
    resourceKind: 'platform.registry',
  );

  static const registryAuthEdit = PlatformCommand(
    'platform.registry.auth-app.update',
    'internal.platform.registry.auth-app.update',
    attempts: 1,
    queueTimeout: Duration(minutes: 1),
    moduleKey: 'internal.auth',
    resourceKind: 'platform.registry.auth-app',
  );

  static const registryMfePromotion = PlatformCommand(
    'platform.registry.mfe.promote',
    'internal.platform.registry.mfe.promote',
    attempts: 1,
    queueTimeout: Duration(minutes: 2),
    moduleKey: 'internal.mfes',
    resourceKind: 'platform.registry.mfe',
  );
}
