import 'dart:convert';

import 'package:suncoast_module_contract/suncoast_module_contract.dart';

final class InternalPlatform {
  const InternalPlatform(this.services);

  final ModuleServices services;

  Future<List<AppRecord>> loadApps() async {
    final rows = await _readInventory(
      'gravitee_directus_api_readitemsplatformapps',
      {
        'fields':
            'id,app_key,display_name,deployment_status,keycloak_realm,'
            'deployed_source_version,last_deployed_at',
        'sort': 'keycloak_realm,app_key',
        'limit': 500,
      },
    );
    return AppRecord.parseList(rows);
  }

  Future<List<DeploymentRecord>> loadDeployments(String appId) async {
    final rows = await _readInventory(
      'gravitee_directus_api_readitemsplatformappoperations',
      {
        'fields': 'app_id.id,operation_type,status,requested_at,started_at,finished_at,date_created',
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
        final data = await services.execute(
          '''
          mutation PlatformManagementAction(\$input: json!) {
            platformManagementAction: $action(input: \$input)
          }
          ''',
          {
            'input': {'query': query},
          },
          operationName: 'PlatformManagementAction',
          // Share Internal web's budget for these queued management reads.
          operationTimeout: const Duration(minutes: 2),
        );
        return _recordRows(data['platformManagementAction']);
      } on GraphqlFailure catch (error) {
        // These actions only read data. Never use this retry for writes.
        if (retry || error.kind != GraphqlError.connection) rethrow;
        await Future<void>.delayed(const Duration(milliseconds: 750));
      }
    }
    throw const GraphqlFailure();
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
  });

  final String id;
  final String name;
  final String key;
  final String status;
  final String realm;
  final String version;
  final DateTime? lastDeployedAt;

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
        ),
  ];
}

final class DeploymentRecord {
  const DeploymentRecord(this.type, this.status, this.date);

  factory DeploymentRecord.fromRow(Map<String, dynamic> row) =>
      DeploymentRecord(
        _text(row['operation_type'], 'Deployment'),
        _text(row['status'], 'Unknown'),
        _date(row['finished_at']) ??
            _date(row['started_at']) ??
            _date(row['requested_at']) ??
            _date(row['date_created']),
      );

  final String type;
  final String status;
  final DateTime? date;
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
