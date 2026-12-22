import 'package:material_ui/material_ui.dart';
import 'package:suncoast_flutter_shell/suncoast_flutter_shell.dart';
import 'package:suncoast_internal_apps/suncoast_internal_apps.dart';
import 'package:suncoast_internal_monitoring/suncoast_internal_monitoring.dart';
import 'package:suncoast_internal_registry/suncoast_internal_registry.dart';
import 'package:suncoast_internal_runtime/suncoast_internal_runtime.dart';
import 'package:suncoast_module_contract/suncoast_module_contract.dart';

const _internalPreview =
    String.fromEnvironment(
      'SUNCOAST_APP_SLUG',
      defaultValue: 'internal-preview',
    ) ==
    'internal-preview';

Widget _internalApps(ModuleServices services) =>
    InternalApps(services: services);

Widget _internalOrganizations(ModuleServices services) =>
    InternalOrganizations(services: services);

Widget _internalRuntime(ModuleServices services) =>
    InternalRuntime(services: services);

Widget _internalOverview(ModuleServices services) =>
    InternalOverview(services: services);

Widget _internalSystems(ModuleServices services) =>
    InternalSystems(services: services);

Widget _internalAuth(ModuleServices services) => InternalRegistry(
  services: services,
  collection: RegistryCollection.authApps,
  showPreviewRegistry: _internalPreview,
);

Widget _internalMfes(ModuleServices services) => InternalRegistry(
  services: services,
  collection: RegistryCollection.modules,
  showPreviewRegistry: _internalPreview,
);

const internalModules = <String, CompiledModule>{
  'internal.apps': (label: 'Apps', build: _internalApps),
  'internal.organizations': (
    label: 'Organization',
    build: _internalOrganizations,
  ),
  'internal.runtime': (label: 'Runtime', build: _internalRuntime),
  'internal.overview': (label: 'Overview', build: _internalOverview),
  'internal.systems': (label: 'Systems', build: _internalSystems),
  'internal.auth': (label: 'Auth', build: _internalAuth),
  'internal.mfes': (label: 'MFEs', build: _internalMfes),
};
