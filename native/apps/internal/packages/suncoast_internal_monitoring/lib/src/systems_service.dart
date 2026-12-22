import 'package:suncoast_module_contract/suncoast_module_contract.dart';

final class SystemsService {
  const SystemsService(this.services);

  static const _action = r'''
    mutation VmStatsAction($input: json!) {
      vmStatsAction: gravitee_vm_stats_api_hasurafetchstats(input: $input)
    }
  ''';
  final ModuleServices services;

  Future<List<MonitoredSystem>> list() async {
    final body = await _request({'action': 'systems'});
    final systems = body['systems'];
    if (systems is! List) throw const GraphqlFailure();
    return [
      for (final row in records(systems))
        if (text(row['id']).isNotEmpty) MonitoredSystem(row),
    ];
  }

  Future<SystemReport> report(
    MonitoredSystem system,
    String sections, {
    bool summary = false,
    Map<String, dynamic> options = const {},
  }) async {
    final body = await _request({
      ...options,
      'system_id': system.id,
      'sections': sections,
      if (summary) ...{'detail': 'summary', 'limit': 1},
    });
    final snapshot = record(body['snapshot']);
    if (snapshot == null ||
        text(snapshot['systemId'], system.id) != system.id) {
      throw const GraphqlFailure();
    }
    return SystemReport(
      snapshot,
      records(body['results'] ?? body['collectors']),
    );
  }

  Future<Map<String, dynamic>> _request(Map<String, dynamic> input) async {
    final result = await services.execute(
      _action,
      {'input': input},
      operationName: 'VmStatsAction',
      operationTimeout: const Duration(seconds: 45),
    );
    return record(result['vmStatsAction']) ?? (throw const GraphqlFailure());
  }
}

final class MonitoredSystem {
  const MonitoredSystem(this.row);

  final Map<String, dynamic> row;

  String get id => text(row['id']);
  String get name => text(row['name'], id);
  Set<String> get sections => {
    for (final section in records(row['sections']))
      if (text(section['id']).isNotEmpty) text(section['id']),
  };
}

final class SystemReport {
  const SystemReport(this.snapshot, this.collectors);

  final Map<String, dynamic> snapshot;
  final List<Map<String, dynamic>> collectors;

  bool _hasCollector(String id) =>
      collectors.isEmpty ||
      collectors.any(
        (collector) => collector['id'] == id && collector['status'] == 'ok',
      );

  bool get incomplete =>
      collectors.any((collector) => collector['status'] != 'ok');
  String get status => incomplete && snapshot['status'] == 'healthy'
      ? 'partial'
      : text(snapshot['status'], 'unknown');
  DateTime? get collectedAt => DateTime.tryParse(text(snapshot['collectedAt']));

  num? metric(String key, String collector) {
    final value = snapshot[key];
    return _hasCollector(collector) && value is num && value.isFinite
        ? value
        : null;
  }

  List<Map<String, dynamic>> rows(String key) => records(snapshot[key]);
}

Map<String, dynamic>? record(Object? value) =>
    value is Map<String, dynamic> ? value : null;

List<Map<String, dynamic>> records(Object? value) =>
    value is List ? value.whereType<Map<String, dynamic>>().toList() : const [];

String text(Object? value, [String fallback = '']) =>
    value is String && value.trim().isNotEmpty ? value.trim() : fallback;
