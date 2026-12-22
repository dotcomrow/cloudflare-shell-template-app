import 'package:material_ui/material_ui.dart';
import 'package:suncoast_internal_apps/suncoast_internal_apps.dart';
import 'package:suncoast_module_contract/suncoast_module_contract.dart';

typedef ModuleBuilder = Widget Function(ModuleServices services);

typedef CompiledModule = ({String label, ModuleBuilder build});

Widget _internalApps(ModuleServices services) =>
    InternalApps(services: services);

Widget _internalOrganizations(ModuleServices services) =>
    InternalOrganizations(services: services);

const moduleFamilies = <String, Map<String, CompiledModule>>{
  'internal': {
    'internal.apps': (label: 'Apps', build: _internalApps),
    'internal.organizations': (
      label: 'Organization',
      build: _internalOrganizations,
    ),
  },
};
