/// Stable, compiled module identifiers understood by this app version.
enum ModuleId {
  apps('internal.apps');

  const ModuleId(this.key);
  final String key;
}

typedef ModuleConfig = ({ModuleId id, String label});

const defaultModules = [(id: ModuleId.apps, label: 'Apps')];

/// Configuration selects compiled modules and controls their labels and order.
/// Unknown modules and unsupported versions are safe on older installs.
List<ModuleConfig> resolveModules(Object? config) {
  if (config is! Map<String, dynamic> || config['version'] != 1) {
    return defaultModules;
  }
  final entries = config['modules'];
  if (entries is! List) return defaultModules;

  final modules = <ModuleConfig>[];
  final seen = <ModuleId>{};
  for (final entry in entries.whereType<Map<String, dynamic>>()) {
    if (entry['enabled'] == false) continue;
    final module = ModuleId.values
        .where((module) => module.key == entry['id'])
        .firstOrNull;
    final label = entry['label'];
    if (module == null ||
        label is! String ||
        label.trim().isEmpty ||
        label.length > 64 ||
        !seen.add(module)) {
      continue;
    }
    modules.add((id: module, label: label.trim()));
  }
  return modules.isEmpty ? defaultModules : List.unmodifiable(modules);
}
