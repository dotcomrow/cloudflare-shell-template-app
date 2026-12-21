import 'package:material_ui/material_ui.dart';
import 'package:suncoast_module_contract/suncoast_module_contract.dart';
import 'package:suncoast_ui/suncoast_ui.dart';

import 'operations.dart';

String statusLabel(String value) {
  final text = value.replaceAll(RegExp(r'[_-]+'), ' ').trim();
  return text.isEmpty
      ? 'Unknown'
      : '${text[0].toUpperCase()}${text.substring(1)}';
}

SuncoastStatus operationStatus(String value) => SuncoastStatus(
  statusLabel(value),
  tone: switch (value) {
    'queued' ||
    'pending' ||
    'waiting' ||
    'requested' ||
    'running' ||
    'in_progress' ||
    'deploying' => SuncoastStatusTone.active,
    'active' || 'success' || 'succeeded' => SuncoastStatusTone.success,
    'error' ||
    'failed' ||
    'failure' ||
    'timed_out' ||
    'expired' ||
    'action_required' => SuncoastStatusTone.error,
    _ => SuncoastStatusTone.neutral,
  },
);

String appActionError(Object error, String fallback) => switch (error) {
  GraphqlFailure(kind: GraphqlError.session) =>
    'Sign out and sign in again to continue.',
  GraphqlFailure(kind: GraphqlError.denied) =>
    'Your account does not have access to this action.',
  GraphqlFailure(kind: GraphqlError.connection) =>
    'Connection interrupted. Refresh to check the current status.',
  GraphqlFailure(kind: GraphqlError.timeout) => 'The service took too long to respond. Refresh to check the current status.',
  OperationRejected(:final status) =>
    'The request ended with status ${statusLabel(status)}. Refresh before trying again.',
  _ => fallback,
};

String shortTime(BuildContext context, DateTime value) {
  final local = value.toLocal();
  final format = MaterialLocalizations.of(context);
  return '${format.formatMediumDate(local)}, '
      '${format.formatTimeOfDay(TimeOfDay.fromDateTime(local))}';
}
