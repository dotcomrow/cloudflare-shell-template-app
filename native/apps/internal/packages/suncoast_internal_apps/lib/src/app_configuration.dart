import 'dart:convert';

const appRealms = {'external': 'External', 'internal': 'Internal'};
const appStatuses = {
  'draft': 'Draft',
  'active': 'Active',
  'suspended': 'Suspended',
  'archived': 'Archived',
};
const appStrategies = {
  'terraform_cloud': 'Terraform Cloud',
  'local_terraform': 'Local Terraform',
};

const appTextFields = [
  'app_key',
  'display_name',
  'production_hostname',
  'preview_hostname',
  'app_auth_slug_production',
  'app_auth_slug_preview',
  'terraform_workspace_production',
  'terraform_workspace_preview',
  'terraform_project',
  'template_source_repo',
  'template_ref',
  'template_commit_sha',
  'config_json',
];

const appRoutingFields = {
  'production_hostname',
  'preview_hostname',
  'app_auth_slug_production',
  'app_auth_slug_preview',
};

final class AppEditorFailure implements Exception {
  const AppEditorFailure(this.message);

  final String message;
}

final class AppOrganization {
  const AppOrganization(this.row);

  static const fields =
      'id,name,organization_key,status,description,default_domain,default_keycloak_realm,'
      'default_cloud_provider,settings_json';

  final Map<String, dynamic> row;

  String get id => _text(row['id']);
  String get key => _text(row['organization_key']);
  String get name => _text(row['name'], _text(row['organization_key'], id));
  String get domain => _domain(_text(row['default_domain']));
  String get realm => _option(row['default_keycloak_realm'], appRealms);
  String get provider => _text(row['default_cloud_provider'], 'cloudflare');
  bool get active => row['status'] == 'active';

  bool matches(String field, Object? value) => _matchesValue(row[field], value);

  String setting(List<String> paths, [String fallback = '']) {
    for (final path in paths) {
      Object? value = row['settings_json'];
      for (final segment in path.split('.')) {
        value = value is Map ? value[segment] : null;
      }
      if (_text(value).isNotEmpty) return _text(value);
    }
    return fallback;
  }
}

const organizationStatuses = {
  'active': 'Active',
  'inactive': 'Inactive',
  'archived': 'Archived',
};

Map<String, dynamic> organizationEditorValues({
  required Map<String, String> input,
  required String status,
  required AppOrganization? existing,
}) {
  final domain = _domain(_text(input['default_domain']));
  if (_text(input['default_domain']).isEmpty ||
      domain.length > 253 ||
      domain.split('.').length < 2) {
    throw const AppEditorFailure('Enter a valid default domain.');
  }
  for (final label in domain.split('.')) {
    _label(label, 'Default domain');
  }
  final name = _text(input['name']);
  if (name.isEmpty) throw const AppEditorFailure('Enter an organization name.');

  Object? settings;
  try {
    settings = jsonDecode(_text(input['settings_json'], '{}'));
  } on FormatException {
    throw const AppEditorFailure('Settings must be a valid JSON object.');
  }
  if (settings is! Map<String, dynamic>) {
    throw const AppEditorFailure('Settings must be a JSON object.');
  }
  final values = {
    'organization_key': _label(input['organization_key'], 'Organization key'),
    'name': name,
    'status': status,
    'description': _text(input['description']),
    'default_domain': domain,
    'settings_json': settings,
    if (existing == null) 'default_cloud_provider': 'cloudflare',
  };
  if (existing != null) {
    values.removeWhere((field, value) => existing.matches(field, value));
  }
  return values;
}

final class AppConfiguration {
  const AppConfiguration(this.row);

  static final fields = [
    'id',
    'organization_id.id',
    'cms_app_id',
    'status',
    'keycloak_realm',
    'domain',
    'cloud_provider',
    'deployment_strategy',
    'deployment_status',
    'cache_refresh_enabled',
    ...appTextFields,
  ].join(',');

  final Map<String, dynamic> row;

  String get id => _text(row['id']);
  String get key => _text(row['app_key']);
  String get realm => _option(row['keycloak_realm'], appRealms);
  String get status => _option(row['status'], appStatuses);
  String get strategy => _option(row['deployment_strategy'], appStrategies);
  String get domain => _domain(_text(row['domain']));
  String get organizationId {
    final value = row['organization_id'];
    return _text(value is Map ? value['id'] : value);
  }

  bool get cacheRefresh => row['cache_refresh_enabled'] != false;

  // An unsuccessful update can still leave previously provisioned resources.
  bool get provisioned =>
      !const {'not_deployed', 'destroyed'}.contains(row['deployment_status']);

  String input(String field) {
    if (field == 'config_json') {
      final value = row[field];
      return value is Map
          ? const JsonEncoder.withIndent('  ').convert(value)
          : '';
    }
    final value = _text(row[field]);
    if (field.endsWith('_hostname') && value.endsWith('.$domain')) {
      return value.substring(0, value.length - domain.length - 1);
    }
    return value;
  }

  Map<String, dynamic> changedFields(Map<String, dynamic> values) => {
    for (final entry in values.entries)
      if (!matches(entry.key, entry.value)) entry.key: entry.value,
  };

  bool matches(String field, Object? value) => _matchesValue(row[field], value);
}

bool _matchesValue(Object? previous, Object? value) {
  if (previous is Map && value is Map) {
    return jsonEncode(_orderedJson(previous)) ==
        jsonEncode(_orderedJson(value));
  }
  return previous == value || (previous == null && value == '');
}

Map<String, dynamic> appEditorValues({
  required Map<String, String> input,
  required AppOrganization? organization,
  required AppConfiguration? existing,
  required String realm,
  required String status,
  required String strategy,
  required bool cacheRefresh,
  Set<String> edited = const {},
}) {
  final key =
      existing?.key ?? _label(input['app_key'], 'App key', maxLength: 46);
  final domain = existing?.domain ?? organization!.domain;
  final previewKey = '$key-preview';
  final production = existing != null && !edited.contains('production_hostname')
      ? existing.row['production_hostname']
      : _hostname(input['production_hostname'], key, domain, 'Production');
  final preview = existing != null && !edited.contains('preview_hostname')
      ? existing.row['preview_hostname']
      : _hostname(input['preview_hostname'], previewKey, domain, 'Preview');
  if (production != null &&
      production == preview &&
      (existing == null ||
          edited.any((field) => field.endsWith('_hostname')))) {
    throw const AppEditorFailure(
      'Production and preview hostnames must be different.',
    );
  }

  final productionSlug =
      existing != null && !edited.contains('app_auth_slug_production')
      ? existing.row['app_auth_slug_production']
      : _authSlug(_text(input['app_auth_slug_production'], key), 'Production');
  final previewSlug =
      existing != null && !edited.contains('app_auth_slug_preview')
      ? existing.row['app_auth_slug_preview']
      : _authSlug(_text(input['app_auth_slug_preview'], previewKey), 'Preview');
  if (productionSlug != null &&
      productionSlug == previewSlug &&
      (existing == null ||
          edited.any((field) => field.startsWith('app_auth_slug_')))) {
    throw const AppEditorFailure(
      'Production and preview sign-in slugs must be different.',
    );
  }

  final productionWorkspace = _text(
    input['terraform_workspace_production'],
    key,
  );
  final previewWorkspace = _text(
    input['terraform_workspace_preview'],
    previewKey,
  );
  if (productionWorkspace == previewWorkspace &&
      (existing == null ||
          edited.any((field) => field.startsWith('terraform_workspace_')))) {
    throw const AppEditorFailure(
      'Production and preview workspaces must be different.',
    );
  }

  final repository = _text(input['template_source_repo']);
  if (repository.isEmpty &&
      (existing == null || edited.contains('template_source_repo'))) {
    throw const AppEditorFailure(
      'Enter the GitHub repository in Deployment settings.',
    );
  }
  final configText = _text(input['config_json']);
  Object? config = <String, dynamic>{};
  if (configText.isNotEmpty) {
    try {
      config = jsonDecode(configText);
    } on FormatException {
      throw const AppEditorFailure(
        'App configuration must be a valid JSON object.',
      );
    }
    if (config is! Map) {
      throw const AppEditorFailure('App configuration must be a JSON object.');
    }
  }

  final values = <String, dynamic>{
    if (existing == null) ...{
      'organization_id': organization!.id,
      'app_key': key,
      'site_key': realm,
      'keycloak_realm': realm,
      'cloud_provider': organization.provider,
      'deployment_status': 'not_deployed',
    },
    'display_name': _text(input['display_name'], key),
    'status': status,
    'deployment_strategy': strategy,
    'production_hostname': production,
    'preview_hostname': preview,
    'app_auth_slug_production': productionSlug,
    'app_auth_slug_preview': previewSlug,
    'terraform_workspace_production': productionWorkspace,
    'terraform_workspace_preview': previewWorkspace,
    'terraform_project': _text(input['terraform_project']),
    'template_source_repo': repository,
    'template_ref': _text(input['template_ref'], 'prod'),
    'template_commit_sha': _text(input['template_commit_sha']),
    'cache_refresh_enabled': cacheRefresh,
    'config_json': config,
  };
  if (existing == null) return values;
  values.removeWhere((field, _) => !edited.contains(field));
  return existing.changedFields(values);
}

String _hostname(String? value, String fallback, String domain, String label) {
  final name = _text(value, fallback);
  // Preserve existing multi-label subdomains when editing unrelated settings.
  final parts = name.split('.');
  return '${parts.map((part) => _label(part, '$label subdomain')).join('.')}.$domain';
}

String _authSlug(String input, String environment) {
  final value = input.toLowerCase();
  if (!RegExp(r'^[a-z0-9][a-z0-9-]{1,62}$').hasMatch(value)) {
    throw AppEditorFailure(
      '$environment sign-in slug must use 2–63 letters, numbers, or hyphens.',
    );
  }
  return value;
}

String _label(String? input, String field, {int maxLength = 63}) {
  final value = _text(input).toLowerCase();
  if (value.length > maxLength ||
      !RegExp(r'^[a-z0-9]+(?:-[a-z0-9]+)*$').hasMatch(value)) {
    throw AppEditorFailure('$field must use letters, numbers, and hyphens.');
  }
  return value;
}

String _domain(String value) {
  final domain = value
      .replaceFirst(RegExp(r'^https?://', caseSensitive: false), '')
      .replaceFirst(RegExp(r'/+$'), '')
      .toLowerCase();
  return domain.isEmpty ? 'suncoast.systems' : domain;
}

String _text(Object? value, [String fallback = '']) =>
    value is String && value.trim().isNotEmpty ? value.trim() : fallback;

String _option(Object? value, Map<String, String> choices) =>
    value is String && choices.containsKey(value) ? value : choices.keys.first;

Object? _orderedJson(Object? value) => switch (value) {
  Map<String, dynamic> value => {
    for (final key in value.keys.toList()..sort())
      key: _orderedJson(value[key]),
  },
  List<Object?> value => value.map(_orderedJson).toList(),
  _ => value,
};
