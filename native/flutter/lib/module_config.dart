typedef ModuleConfig = ({String id, String label});

/// Directus can reorder, relabel, or disable the modules compiled into this app.
List<ModuleConfig> resolveModules(
  Object? config,
  Map<String, String> compiled,
) {
  final defaults = [
    for (final entry in compiled.entries) (id: entry.key, label: entry.value),
  ];
  if (config is! Map<String, dynamic> || config['version'] != 1) {
    return defaults;
  }
  final entries = config['modules'];
  if (entries is! List) return defaults;

  final modules = <ModuleConfig>[];
  final seen = <String>{};
  var hasKnownModule = false;
  for (final entry in entries.whereType<Map<String, dynamic>>()) {
    final id = entry['id'];
    if (id is! String || !compiled.containsKey(id)) continue;
    final label = entry['label'];
    if (label is! String || label.trim().isEmpty || label.length > 64) continue;
    if (!seen.add(id)) continue;
    hasKnownModule = true;
    if (entry['enabled'] != false) modules.add((id: id, label: label.trim()));
  }
  return hasKnownModule ? List.unmodifiable(modules) : defaults;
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
