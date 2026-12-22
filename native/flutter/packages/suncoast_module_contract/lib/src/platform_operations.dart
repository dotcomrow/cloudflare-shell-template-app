part of '../suncoast_module_contract.dart';

const _submitDocument = r'''
mutation SubmitPlatformOperation($input: json!) {
  publish_async_request(input: $input)
}
''';

const _receiptFields = '''
  graphql_client_async_messages(where: {request_id: {_eq: \$operationId}}, limit: 1) {
    request_id status response_payload
  }
''';

const _watchDocument =
    'subscription StreamPlatformOperation(\$operationId: String!) { $_receiptFields }';
const _getDocument =
    'query GetPlatformOperation(\$operationId: String!) { $_receiptFields }';

enum PlatformCommand {
  deploy(
    'platform.app.deploy',
    'internal.platform.app-deployment.queue',
    attempts: 3,
    queueTimeout: Duration(minutes: 10),
  ),
  androidRelease(
    'platform.app.android-release',
    'internal.platform.app-android-release',
    attempts: 1,
    queueTimeout: Duration(minutes: 5),
  ),
  runtimeCanary(
    'platform.runtime-canary.run',
    'internal.platform.runtime-canary.run',
    attempts: 1,
    queueTimeout: Duration(minutes: 5),
    moduleKey: 'internal.runtime',
    resourceKind: 'platform.runtime-canary',
  ),
  registryInventory(
    'platform.registry.inventory.read',
    'internal.platform.registry.inventory.read',
    attempts: 1,
    queueTimeout: Duration(minutes: 1),
    moduleKey: 'internal.registry',
    resourceKind: 'platform.registry',
  ),
  registryDetail(
    'platform.registry.detail.read',
    'internal.platform.registry.detail.read',
    attempts: 1,
    queueTimeout: Duration(minutes: 1),
    moduleKey: 'internal.registry',
    resourceKind: 'platform.registry',
  ),
  registryAuthEdit(
    'platform.registry.auth-app.update',
    'internal.platform.registry.auth-app.update',
    attempts: 1,
    queueTimeout: Duration(minutes: 1),
    moduleKey: 'internal.auth',
    resourceKind: 'platform.registry.auth-app',
  ),
  registryMfePromotion(
    'platform.registry.mfe.promote',
    'internal.platform.registry.mfe.promote',
    attempts: 1,
    queueTimeout: Duration(minutes: 2),
    moduleKey: 'internal.mfes',
    resourceKind: 'platform.registry.mfe',
  );

  const PlatformCommand(
    this.operation,
    this.type, {
    required this.attempts,
    required this.queueTimeout,
    this.moduleKey = 'internal.apps',
    this.resourceKind = 'platform.app',
  });

  final String operation;
  final String type;
  final int attempts;
  final Duration queueTimeout;
  final String moduleKey;
  final String resourceKind;
}

final class OperationPending implements Exception {
  const OperationPending(this.requestId);

  final String requestId;
}

final class OperationRejected implements Exception {
  const OperationRejected(this.status);

  final String status;
}

/// Stops receipt tracking when its screen is removed.
final class OperationTracking {
  final _lifetime = StreamController<void>.broadcast();

  bool get closed => _lifetime.isClosed;

  void close() => unawaited(_lifetime.close());
}

/// The browser and installed client submit through the existing Kafka ingress.
/// Status uses the same authenticated GraphQL connection as the command.
final class PlatformOperations {
  const PlatformOperations(this.services);

  final ModuleServices services;

  Future<Map<String, dynamic>> submit({
    required PlatformCommand command,
    required String resourceId,
    required String resourceName,
    required Map<String, dynamic> payload,
    required OperationTracking tracking,
  }) async {
    final requestId = newPlatformId();
    final Map<String, dynamic> response;
    try {
      response = await services.execute(_submitDocument, {
        'input': {
          'request_id': requestId,
          'handler': 'platform-operation-worker',
          'operation': command.operation,
          'payload': payload,
          'priority': 'normal',
          'expires_at': DateTime.now()
              .toUtc()
              .add(command.queueTimeout)
              .toIso8601String(),
          'metadata': {
            'operation_type': command.type,
            'operation_version': '1.0.0',
            'module_key': command.moduleKey,
            'max_attempts': command.attempts,
            'cancelable': false,
            'correlation_id': requestId,
            'result_retention_seconds': 604800,
            'resource': {
              'kind': command.resourceKind,
              'id': resourceId,
              'displayName': resourceName,
            },
          },
        },
      }, operationName: 'SubmitPlatformOperation');
    } on GraphqlFailure catch (error) {
      if (error.kind == GraphqlError.connection ||
          error.kind == GraphqlError.timeout) {
        // Ingress may already have accepted the command. Read its receipt first.
        return waitForResult(requestId, tracking);
      }
      rethrow;
    }
    final receipt = response['publish_async_request'];
    if (receipt is! Map || receipt['request_id'] != requestId) {
      throw OperationPending(requestId);
    }
    return waitForResult(requestId, tracking);
  }

  Future<Map<String, dynamic>> waitForResult(
    String requestId,
    OperationTracking tracking,
  ) async {
    final variables = {'operationId': requestId};
    Map<String, dynamic>? terminal;
    if (tracking.closed) throw OperationPending(requestId);
    try {
      terminal = await _watchReceipt(variables, requestId, tracking);
    } on TimeoutException {
      // Continue with bounded receipt reads if the subscription stalls.
    } on GraphqlFailure catch (error) {
      if (error.kind == GraphqlError.session ||
          error.kind == GraphqlError.denied) {
        throw OperationPending(requestId);
      }
    }
    if (terminal != null) return _result(terminal);

    final deadline = DateTime.now().add(const Duration(minutes: 2));
    while (!tracking.closed && DateTime.now().isBefore(deadline)) {
      try {
        final data = await services.execute(
          _getDocument,
          variables,
          operationName: 'GetPlatformOperation',
          operationTimeout: const Duration(seconds: 5),
        );
        terminal = _terminal(data, requestId);
        if (terminal != null) return _result(terminal);
      } on GraphqlFailure catch (error) {
        if (error.kind == GraphqlError.session ||
            error.kind == GraphqlError.denied) {
          break;
        }
      }
      await Future<void>.delayed(const Duration(seconds: 4));
    }
    throw OperationPending(requestId);
  }

  Future<Map<String, dynamic>?> _watchReceipt(
    Map<String, dynamic> variables,
    String requestId,
    OperationTracking tracking,
  ) async {
    final result = Completer<Map<String, dynamic>?>();
    final stream = services
        .subscribe(
          _watchDocument,
          variables,
          operationName: 'StreamPlatformOperation',
        )
        .listen(
          (data) {
            final terminal = _terminal(data, requestId);
            if (terminal != null && !result.isCompleted) {
              result.complete(terminal);
            }
          },
          onError: (Object error, StackTrace stack) {
            if (!result.isCompleted) result.completeError(error, stack);
          },
          onDone: () {
            if (!result.isCompleted) result.complete(null);
          },
        );
    final stop = tracking._lifetime.stream.listen(
      null,
      onDone: () {
        if (!result.isCompleted) result.complete(null);
      },
    );
    try {
      return await result.future.timeout(const Duration(seconds: 20));
    } finally {
      unawaited(stream.cancel());
      unawaited(stop.cancel());
    }
  }
}

Map<String, dynamic>? _terminal(Map<String, dynamic> data, String requestId) {
  final rows = data['graphql_client_async_messages'];
  if (rows is! List) return null;
  return rows
      .whereType<Map<String, dynamic>>()
      .where(
        (row) =>
            row['request_id'] == requestId &&
            const {
              'succeeded',
              'completed',
              'failed',
              'error',
              'cancelled',
              'canceled',
              'expired',
              'dead-lettered',
              'dead_lettered',
            }.contains(row['status']),
      )
      .firstOrNull;
}

Map<String, dynamic> _result(Map<String, dynamic> receipt) {
  final status = receipt['status'];
  if (status != 'succeeded' && status != 'completed') {
    throw OperationRejected(status is String ? status : 'failed');
  }
  final result = receipt['response_payload'];
  if (result is Map<String, dynamic>) return result;
  throw OperationPending(receipt['request_id'] as String);
}

String newPlatformId() {
  final random = Random.secure();
  final bytes = List.generate(16, (_) => random.nextInt(256));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  final hex = bytes
      .map((byte) => byte.toRadixString(16).padLeft(2, '0'))
      .join();
  return '${hex.substring(0, 8)}-${hex.substring(8, 12)}-${hex.substring(12, 16)}-'
      '${hex.substring(16, 20)}-${hex.substring(20)}';
}
