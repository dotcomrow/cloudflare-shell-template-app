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

typedef ConfiguredImage = ({Uri url, String alt});

Map<String, ConfiguredImage> resolveImages(Object? config, String host) {
  if (config is! Map<String, dynamic> || config['version'] != 1) {
    return const {};
  }
  final entries = config['images'];
  if (entries is! Map<String, dynamic>) return const {};

  final fileIdPattern = RegExp(
    r'^[a-fA-F0-9]{8}(?:-[a-fA-F0-9]{4}){3}-[a-fA-F0-9]{12}$',
  );
  final images = <String, ConfiguredImage>{};
  for (final entry in entries.entries.take(50)) {
    final image = entry.value;
    if (image is! Map<String, dynamic>) continue;
    final fileId = image['file_id'];
    final alt = image['alt'];
    if (fileId is! String ||
        !fileIdPattern.hasMatch(fileId) ||
        alt is! String ||
        alt.length > 160) {
      continue;
    }
    images[entry.key] = (
      url: Uri.https(host, '/assets/${fileId.toLowerCase()}'),
      alt: alt.trim(),
    );
  }
  return Map.unmodifiable(images);
}
