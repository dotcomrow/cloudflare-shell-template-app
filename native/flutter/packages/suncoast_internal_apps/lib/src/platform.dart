import 'dart:convert';

import 'package:suncoast_module_contract/suncoast_module_contract.dart';

import 'operations.dart';

final class InternalPlatform {
  const InternalPlatform(this.services);

  final ModuleServices services;

  static const _appFields =
      'id,app_key,display_name,deployment_status,keycloak_realm,'
      'deployed_source_version,last_deployed_at,preview_hostname';

  Future<List<AppRecord>> loadApps() async {
    final rows = await _readInventory(
      'gravitee_directus_api_readitemsplatformapps',
      {'fields': _appFields, 'sort': 'keycloak_realm,app_key', 'limit': 500},
    );
    return AppRecord.parseList(rows);
  }

  Future<AppRecord> loadApp(String appId) async {
    final rows = await _readInventory(
      'gravitee_directus_api_readitemsplatformapps',
      {'fields': _appFields, 'filter[id][_eq]': appId, 'limit': 1},
    );
    final app = AppRecord.parseList(rows)
        .where((app) => app.id == appId)
        .firstOrNull;
    if (app == null) throw const GraphqlFailure();
    return app;
  }

  Future<Map<String, dynamic>> deploy(
    AppRecord app,
    OperationTracking tracking,
  ) => PlatformOperations(services).submit(
    command: PlatformCommand.deploy,
    tracking: tracking,
    appId: app.id,
    appName: app.name,
    payload: {
      'app_id': app.id,
      'app_key': app.key,
      'realm': app.realm,
      'operation_type': app.needsInitialDeployment ? 'create' : 'update',
    },
  );

  Future<void> cancelDeployment(
    AppRecord app,
    DeploymentRecord operation,
  ) async {
    if (operation.id.isEmpty || !operation.active || !operation.isDeployment) {
      throw const GraphqlFailure();
    }
    final result = await _action(
      'gravitee_platform_deploy_api_canceloperation',
      {
        'path': {'id': operation.id},
        'body': {
          'reason': 'Canceled from Internal Apps for ${app.realm}/${app.key}.',
        },
      },
    );
    if (_unwrapResult(result)?['ok'] != true) throw const GraphqlFailure();
  }

  Future<List<StoreRun>> storeReleases(
    AppRecord app,
    StoreMode mode,
    OperationTracking tracking,
  ) async {
    if (!app.supportsStoreReleases) {
      throw const GraphqlFailure(GraphqlError.denied);
    }
    return StoreRun.parseList(
      await PlatformOperations(services).submit(
        command: PlatformCommand.androidRelease,
        tracking: tracking,
        appId: app.id,
        appName: 'Internal Preview',
        payload: {'app_id': app.id, 'mode': mode.name},
      ),
    );
  }

  Future<List<DeploymentRecord>> loadDeployments(String appId) async {
    final rows = await _readInventory(
      'gravitee_directus_api_readitemsplatformappoperations',
      {
        'fields': 'id,app_id.id,operation_type,status,requested_at,started_at,finished_at,date_created',
        'filter[app_id][_eq]': appId,
        'sort': '-date_created',
        'limit': 30,
      },
    );
    return [
      for (final row in rows)
        if (_appId(row['app_id']) == appId) DeploymentRecord.fromRow(row),
    ];
  }

  Future<List<Map<String, dynamic>>> _readInventory(
    String action,
    Map<String, Object> query,
  ) async {
    for (final retry in [false, true]) {
      try {
        return _recordRows(await _action(action, {'query': query}));
      } on GraphqlFailure catch (error) {
        // These actions only read data. Never use this retry for writes.
        if (retry || error.kind != GraphqlError.connection) rethrow;
        await Future<void>.delayed(const Duration(milliseconds: 750));
      }
    }
    throw const GraphqlFailure();
  }

  Future<Object?> _action(String action, Map<String, dynamic> input) async {
    final response = await services.execute(
      '''
      mutation PlatformManagementAction(\$input: json!) {
        platformManagementAction: $action(input: \$input)
      }
      ''',
      {'input': input},
      operationName: 'PlatformManagementAction',
      operationTimeout: const Duration(minutes: 2),
    );
    return response['platformManagementAction'];
  }
}

final class AppRecord {
  const AppRecord(
    this.name,
    this.key,
    this.status, {
    this.id = '',
    this.realm = '',
    this.version = '',
    this.lastDeployedAt,
    this.previewHostname = '',
  });

  final String id;
  final String name;
  final String key;
  final String status;
  final String realm;
  final String version;
  final DateTime? lastDeployedAt;
  final String previewHostname;

  bool get supportsStoreReleases =>
      id.isNotEmpty &&
      realm == 'internal' &&
      key == 'internal' &&
      previewHostname == 'internal-preview.suncoast.systems';
  bool get busy => const {'queued', 'deploying', 'destroying'}.contains(status);
  bool get needsInitialDeployment =>
      status == 'not_deployed' || status == 'destroyed';

  static List<AppRecord> parseList(Object? value) => [
    for (final row in _recordRows(value))
      if (_text(row['app_key']) case final key when key.isNotEmpty)
        AppRecord(
          _text(row['display_name'], key),
          key,
          _text(row['deployment_status'], 'Unknown'),
          id: _text(row['id']),
          realm: _text(row['keycloak_realm']),
          version: _text(row['deployed_source_version']),
          lastDeployedAt: _date(row['last_deployed_at']),
          previewHostname: _text(row['preview_hostname']),
        ),
  ];
}

final class DeploymentRecord {
  const DeploymentRecord(
    this.type,
    this.status,
    this.date, {
    required this.id,
    this.finished = false,
  });

  factory DeploymentRecord.fromRow(Map<String, dynamic> row) =>
      DeploymentRecord(
        _text(row['operation_type'], 'Deployment'),
        _text(row['status'], 'Unknown'),
        _date(row['finished_at']) ??
            _date(row['started_at']) ??
            _date(row['requested_at']) ??
            _date(row['date_created']),
        id: _text(row['id']),
        finished: _date(row['finished_at']) != null,
      );

  final String type;
  final String status;
  final DateTime? date;
  final String id;
  final bool finished;

  bool get active => !finished && const {'queued', 'running'}.contains(status);
  bool get isDeployment =>
      const {'create', 'update', 'redeploy'}.contains(type);
}

enum StoreMode { list, build, sign, upload }

final class StoreRun {
  const StoreRun(
    this.id,
    this.mode,
    this.status,
    this.conclusion,
    this.createdAt,
  );

  final int id;
  final StoreMode mode;
  final String status;
  final String? conclusion;
  final DateTime? createdAt;

  bool get active => status != 'completed';
  bool get canDownload =>
      !active && conclusion == 'success' && mode != StoreMode.upload;

  Uri get url => Uri.https(
    'github.com',
    '/dotcomrow/cloudflare-shell-template-app/actions/runs/$id',
  );

  static List<StoreRun> parseList(Map<String, dynamic> response) {
    final values = response['runs'];
    if (values is! List) throw const GraphqlFailure();
    return [
      for (final row in values.whereType<Map<String, dynamic>>())
        if (row['id'] case final int id when id > 0 && id <= 9007199254740991)
          if (StoreMode.values
                  .where((mode) => mode.name == row['mode'])
                  .firstOrNull
              case final mode?
              when mode != StoreMode.list && row['status'] is String)
            StoreRun(
              id,
              mode,
              row['status'] as String,
              row['conclusion'] is String ? row['conclusion'] as String : null,
              _date(row['created_at']),
            ),
    ];
  }
}

Map? _unwrapResult(Object? value) {
  for (var depth = 0; depth < 6; depth++) {
    if (value is String) {
      try {
        value = jsonDecode(value);
      } on FormatException {
        return null;
      }
    }
    if (value is! Map) continue;
    if (value.containsKey('ok')) return value;
    value =
        value['body'] ?? value['response'] ?? value['result'] ?? value['data'];
  }
  return null;
}

List<Map<String, dynamic>> _recordRows(Object? value) {
  for (var depth = 0; depth < 6; depth++) {
    if (value is List) {
      return value.whereType<Map<String, dynamic>>().toList(growable: false);
    }
    if (value is String) {
      try {
        value = jsonDecode(value);
      } on FormatException {
        break;
      }
      continue;
    }
    if (value is! Map) break;
    for (final key in ['data', 'items', 'records', 'rows']) {
      if (value[key] case final List rows) {
        return rows.whereType<Map<String, dynamic>>().toList(growable: false);
      }
    }
    value =
        value['body'] ??
        value['response'] ??
        value['result'] ??
        value['payload'] ??
        value['data'] ??
        value['items'];
  }
  throw const GraphqlFailure();
}

String _text(Object? value, [String fallback = '']) =>
    value is String && value.trim().isNotEmpty ? value.trim() : fallback;

DateTime? _date(Object? value) =>
    value is String ? DateTime.tryParse(value) : null;

String _appId(Object? value) =>
    value is Map ? _text(value['id']) : _text(value);
