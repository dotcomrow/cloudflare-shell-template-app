import 'package:material_ui/material_ui.dart';
import 'package:suncoast_internal_apps/suncoast_internal_apps.dart';
import 'package:suncoast_internal_monitoring/suncoast_internal_monitoring.dart';
import 'package:suncoast_internal_runtime/suncoast_internal_runtime.dart';
import 'package:suncoast_module_contract/suncoast_module_contract.dart';

typedef ModuleBuilder = Widget Function(ModuleServices services);

typedef CompiledModule = ({String label, ModuleBuilder build});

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

const moduleFamilies = <String, Map<String, CompiledModule>>{
  'internal': {
    'internal.apps': (label: 'Apps', build: _internalApps),
    'internal.organizations': (
      label: 'Organization',
      build: _internalOrganizations,
    ),
    'internal.runtime': (label: 'Runtime', build: _internalRuntime),
    'internal.overview': (label: 'Overview', build: _internalOverview),
    'internal.systems': (label: 'Systems', build: _internalSystems),
  },
};
