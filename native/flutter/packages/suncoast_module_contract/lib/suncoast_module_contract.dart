import 'dart:async';
import 'dart:math';

part 'src/platform_operations.dart';

/// The host owns credentials and multiplexes all feature operations.
abstract interface class ModuleServices {
  Future<Map<String, dynamic>> execute(
    String document,
    Map<String, dynamic> variables, {
    String? operationName,
    Duration? operationTimeout,
  });

  Stream<Map<String, dynamic>> subscribe(
    String document,
    Map<String, dynamic> variables, {
    String? operationName,
  });
}

enum GraphqlError { connection, session, denied, operation, timeout }

final class GraphqlFailure implements Exception {
  const GraphqlFailure([this.kind = GraphqlError.operation]);

  final GraphqlError kind;
}
