import 'package:suncoast_internal_operations/suncoast_internal_operations.dart';
import 'package:suncoast_module_contract/suncoast_module_contract.dart';

final class RuntimeStatus {
  const RuntimeStatus(this.services);

  final ModuleServices services;

  static const _action = r'''
    mutation RuntimeStatusAction($input: json!) {
      runtimeStatusAction: gravitee_runtime_status_api_hasurafetchruntimestatus(input: $input)
    }
  ''';

  Future<RuntimeSnapshot> summary() async {
    final body = await _request({'action': 'summary'});
    final snapshot = _record(body['summary']) ?? body;
    if (snapshot['items'] is! List) throw const GraphqlFailure();
    return RuntimeSnapshot(
      checks: [
        for (final item in _records(snapshot['items']))
          if (_record(item['definition']) case final definition?
              when _text(definition['key']).isNotEmpty)
            RuntimeCheck(definition, _record(item['latest_run'])),
      ],
      generatedAt: DateTime.tryParse(_text(snapshot['generated_at'])),
    );
  }

  Future<RuntimeRun> details(String runId) async {
    final body = await _request({'action': 'run_detail', 'run_id': runId});
    final result = RuntimeRun.fromResponse(body);
    if (result.id != runId) throw const GraphqlFailure();
    return result;
  }

  Future<RuntimeRun> run(RuntimeCheck check, OperationTracking tracking) async {
    final body = await PlatformOperations(services).submit(
      command: InternalCommands.runtimeCanary,
      resourceId: check.key,
      resourceName: check.name,
      payload: {'definition_key': check.key, 'source': 'manual'},
      tracking: tracking,
    );
    return RuntimeRun.fromResponse(body);
  }

  Future<RuntimeRun> checkReceipt(
    String id,
    OperationTracking tracking,
  ) async => RuntimeRun.fromResponse(
    await PlatformOperations(services).waitForResult(id, tracking),
  );

  Future<Map<String, dynamic>> _request(Map<String, dynamic> input) async {
    final response = await services.execute(
      _action,
      {'input': input},
      operationName: 'RuntimeStatusAction',
      operationTimeout: const Duration(seconds: 30),
    );
    return _record(response['runtimeStatusAction']) ??
        (throw const GraphqlFailure());
  }
}

final class RuntimeSnapshot {
  const RuntimeSnapshot({required this.checks, this.generatedAt});

  final List<RuntimeCheck> checks;
  final DateTime? generatedAt;
}

final class RuntimeCheck {
  const RuntimeCheck(this.definition, this.latest);

  final Map<String, dynamic> definition;
  final Map<String, dynamic>? latest;

  String get key => _text(definition['key']);
  String get name => _text(definition['name'], key);
  String get domain => _text(definition['domain'], key);
  bool get enabled => definition['enabled'] == true;
  String get summary =>
      _text(latest?['summary'], _text(definition['description']));
  String get runId => _text(latest?['id']);
  String get severity => _text(latest?['severity'], 'unknown');
  DateTime? get startedAt => DateTime.tryParse(_text(latest?['started_at']));
  String get trigger => _text(latest?['trigger_source']);
  num? get durationMs => _duration(latest?['duration_ms']);
}

final class RuntimeRun {
  const RuntimeRun(this.header, this.steps);

  factory RuntimeRun.fromResponse(Map<String, dynamic> response) {
    final body =
        _record(response['detail']) ?? _record(response['result']) ?? response;
    final run = _record(body['run']);
    if (run == null || _text(run['id']).isEmpty) {
      throw const GraphqlFailure();
    }
    return RuntimeRun(
      RuntimeResult(run),
      _records(body['steps']).map(RuntimeResult.new).toList(),
    );
  }

  final RuntimeResult header;
  final List<RuntimeResult> steps;

  String get id => _text(header.row['id']);
  String get requestId => _text(header.row['request_id']);
}

final class RuntimeResult {
  const RuntimeResult(this.row);

  final Map<String, dynamic> row;

  String get name => _text(row['name'], _text(row['step_key']));
  String get status => _text(row['status'], 'unknown');
  String get severity => _text(row['severity'], 'unknown');
  String get summary => _text(row['summary']);
  String get error => _text(row['error']);
  num? get durationMs => _duration(row['duration_ms']);
}

Map<String, dynamic>? _record(Object? value) =>
    value is Map<String, dynamic> ? value : null;

Iterable<Map<String, dynamic>> _records(Object? value) =>
    value is List ? value.whereType<Map<String, dynamic>>() : const [];

String _text(Object? value, [String fallback = '']) =>
    value is String && value.isNotEmpty ? value : fallback;

num? _duration(Object? value) => value is num && value.isFinite ? value : null;
