import 'dart:async';

import 'package:material_ui/material_ui.dart';
import 'package:suncoast_module_contract/suncoast_module_contract.dart';
import 'package:suncoast_ui/suncoast_ui.dart';

import 'src/runtime_status.dart';
export 'src/runtime_status.dart' show RuntimeSnapshot, RuntimeStatus;

class InternalRuntime extends StatefulWidget {
  const InternalRuntime({super.key, required this.services});

  final ModuleServices services;

  @override
  State<InternalRuntime> createState() => _InternalRuntimeState();
}

class _InternalRuntimeState extends State<InternalRuntime> {
  late final _runtime = RuntimeStatus(widget.services);
  final _tracking = OperationTracking();
  RuntimeSnapshot? _snapshot;
  bool _loading = false;
  bool _running = false;
  String? _loadError;
  String? _runError;
  String? _pendingId;

  @override
  void initState() {
    super.initState();
    unawaited(_refresh());
  }

  @override
  void dispose() {
    _tracking.close();
    super.dispose();
  }

  Future<void> _refresh() async {
    if (_loading) return;
    setState(() {
      _loading = true;
      _loadError = null;
    });
    try {
      final snapshot = await _runtime.summary();
      if (mounted) setState(() => _snapshot = snapshot);
    } catch (error) {
      if (mounted) {
        setState(
          () => _loadError = _errorLabel(error, 'Could not load checks.'),
        );
      }
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _start(RuntimeCheck check) async {
    final confirmed = await confirmSuncoastAction(
      context,
      title: 'Run this check?',
      message: check.name,
      action: 'Run check',
    );
    if (confirmed && mounted) {
      await _watchRun(check.name, () => _runtime.run(check, _tracking));
    }
  }

  Future<void> _watchRun(
    String name,
    Future<RuntimeRun> Function() watch,
  ) async {
    if (_running) return;
    setState(() {
      _running = true;
      _runError = null;
    });
    try {
      final result = await watch();
      if (!mounted) return;
      setState(() => _pendingId = null);
      unawaited(_refresh());
      _openRun(name, () async => result);
    } on OperationPending catch (error) {
      if (mounted) {
        setState(() => _pendingId = error.requestId);
      }
    } catch (error) {
      if (mounted) {
        setState(() {
          _pendingId = null;
          _runError = _errorLabel(error, 'Could not run this check.');
        });
      }
    } finally {
      if (mounted) setState(() => _running = false);
    }
  }

  void _openRun(String name, Future<RuntimeRun> Function() load) {
    unawaited(
      Navigator.of(context).push<void>(
        MaterialPageRoute(
          builder: (_) => _RunDetails(name: name, load: load),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final snapshot = _snapshot;
    final checks = snapshot?.checks ?? const <RuntimeCheck>[];
    final enabled = checks.where((check) => check.enabled);
    final layout = SuncoastLayout.of(context);
    return Center(
      child: ConstrainedBox(
        constraints: BoxConstraints(maxWidth: layout.contentWidth),
        child: ListView(
          padding: EdgeInsets.all(layout.pagePadding),
          children: [
            Row(
              children: [
                Expanded(
                  child: Text(
                    'Canary status',
                    style: Theme.of(context).textTheme.titleLarge,
                  ),
                ),
                TextButton.icon(
                  onPressed: _loading ? null : _refresh,
                  icon: const Icon(Icons.refresh),
                  label: const Text('Refresh'),
                ),
              ],
            ),
            if (_loading) const LinearProgressIndicator(),
            if (snapshot?.generatedAt case final time?)
              Text('Updated ${_time(context, time)}'),
            if (snapshot != null)
              Wrap(
                spacing: 8,
                runSpacing: 4,
                children: [
                  Chip(
                    label: Text(
                      '${enabled.length} of ${checks.length} enabled',
                    ),
                  ),
                  for (final severity in [
                    'healthy',
                    'warning',
                    'critical',
                    'unknown',
                  ])
                    _severityChip(
                      severity,
                      label:
                          '${enabled.where((check) => _severity(check.severity) == severity).length} $severity',
                    ),
                ],
              ),
            if (_loadError case final error?) _Notice(error),
            if (_runError case final error?) _Notice(error),
            if (_running) const _Notice('Waiting for the canary result…'),
            if (_pendingId case final id?) ...[
              const _Notice('This check is still pending.'),
              SelectableText(id),
              Align(
                alignment: Alignment.centerLeft,
                child: TextButton(
                  onPressed: _running
                      ? null
                      : () => _watchRun(
                          'Canary result',
                          () => _runtime.checkReceipt(id, _tracking),
                        ),
                  child: const Text('Check request'),
                ),
              ),
            ],
            if (snapshot != null && checks.isEmpty)
              const _Notice('No runtime checks were returned.'),
            for (final check in checks)
              _CheckCard(
                check: check,
                showDetails: check.runId.isEmpty
                    ? null
                    : () => _openRun(
                        check.name,
                        () => _runtime.details(check.runId),
                      ),
                run:
                    check.enabled &&
                        !_running &&
                        !_loading &&
                        _pendingId == null
                    ? () => _start(check)
                    : null,
              ),
          ],
        ),
      ),
    );
  }
}

class _CheckCard extends StatelessWidget {
  const _CheckCard({required this.check, this.showDetails, this.run});

  final RuntimeCheck check;
  final VoidCallback? showDetails;
  final VoidCallback? run;

  @override
  Widget build(BuildContext context) => Card(
    child: Padding(
      padding: const EdgeInsets.all(16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(check.name, style: Theme.of(context).textTheme.titleMedium),
          Text(check.domain),
          if (check.enabled)
            _severityChip(check.severity)
          else
            const SuncoastStatus('Disabled'),
          if (check.summary.isNotEmpty) Text(check.summary),
          const SizedBox(height: 8),
          if (check.startedAt case final time?)
            Text('Started ${_time(context, time)}')
          else
            const Text('Never run'),
          if (check.durationMs case final duration?)
            Text('Duration ${_duration(duration)}'),
          if (check.trigger.isNotEmpty)
            Text('Trigger ${_label(check.trigger)}'),
          Wrap(
            spacing: 8,
            children: [
              TextButton(onPressed: showDetails, child: const Text('Details')),
              FilledButton(onPressed: run, child: const Text('Run')),
            ],
          ),
        ],
      ),
    ),
  );
}

class _RunDetails extends StatefulWidget {
  const _RunDetails({required this.name, required this.load});

  final String name;
  final Future<RuntimeRun> Function() load;

  @override
  State<_RunDetails> createState() => _RunDetailsState();
}

class _RunDetailsState extends State<_RunDetails> {
  late Future<RuntimeRun> _result = widget.load();

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(title: const Text('Run details')),
    body: SafeArea(
      child: FutureBuilder<RuntimeRun>(
        future: _result,
        builder: (context, snapshot) {
          final result = snapshot.data;
          if (snapshot.connectionState != ConnectionState.done) {
            return const Center(child: CircularProgressIndicator());
          }
          if (result == null) {
            return Center(
              child: TextButton.icon(
                onPressed: () => setState(() => _result = widget.load()),
                icon: const Icon(Icons.refresh),
                label: const Text('Could not load run details. Retry'),
              ),
            );
          }
          final layout = SuncoastLayout.of(context);
          return Center(
            child: ConstrainedBox(
              constraints: BoxConstraints(maxWidth: layout.contentWidth),
              child: ListView(
                padding: EdgeInsets.all(layout.pagePadding),
                children: [
                  _ResultCard(
                    title: widget.name,
                    result: result.header,
                    requestId: result.requestId,
                  ),
                  const SizedBox(height: 12),
                  Text('Steps', style: Theme.of(context).textTheme.titleLarge),
                  if (result.steps.isEmpty)
                    const _Notice('No step results were returned.'),
                  for (final step in result.steps)
                    _ResultCard(
                      title: step.name.isEmpty ? 'Step' : step.name,
                      result: step,
                    ),
                ],
              ),
            ),
          );
        },
      ),
    ),
  );
}

class _ResultCard extends StatelessWidget {
  const _ResultCard({
    required this.title,
    required this.result,
    this.requestId = '',
  });

  final String title;
  final RuntimeResult result;
  final String requestId;

  @override
  Widget build(BuildContext context) => Card(
    child: Padding(
      padding: const EdgeInsets.all(16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(title, style: Theme.of(context).textTheme.titleMedium),
          Wrap(
            spacing: 8,
            children: [
              _severityChip(result.severity),
              Chip(label: Text(_label(result.status))),
            ],
          ),
          if (result.durationMs case final duration?)
            Text('Duration ${_duration(duration)}'),
          if (requestId.isNotEmpty) SelectableText('Request $requestId'),
          if (result.summary.isNotEmpty) Text(result.summary),
          if (result.error.isNotEmpty && result.error != result.summary)
            SelectableText(
              result.error,
              style: TextStyle(color: Theme.of(context).colorScheme.error),
            ),
        ],
      ),
    ),
  );
}

class _Notice extends StatelessWidget {
  const _Notice(this.message);

  final String message;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.symmetric(vertical: 8),
    child: Text(message),
  );
}

String _severity(String value) =>
    const {'healthy', 'warning', 'critical'}.contains(value)
    ? value
    : 'unknown';

SuncoastStatus _severityChip(String severity, {String? label}) =>
    SuncoastStatus(
      label ?? _label(_severity(severity)),
      tone: switch (severity) {
        'healthy' => SuncoastStatusTone.success,
        'warning' => SuncoastStatusTone.active,
        'critical' => SuncoastStatusTone.error,
        _ => SuncoastStatusTone.neutral,
      },
    );

String _time(BuildContext context, DateTime time) {
  final local = time.toLocal();
  final format = MaterialLocalizations.of(context);
  return '${format.formatMediumDate(local)}, ${format.formatTimeOfDay(TimeOfDay.fromDateTime(local))}';
}

String _duration(num milliseconds) => milliseconds < 1000
    ? '${milliseconds.round()} ms'
    : '${(milliseconds / 1000).toStringAsFixed(1)} s';

String _label(String value) =>
    '${value[0].toUpperCase()}${value.substring(1).replaceAll('_', ' ')}';

String _errorLabel(Object error, String fallback) => switch (error) {
  GraphqlFailure(kind: GraphqlError.session) => 'Sign in again to continue.',
  GraphqlFailure(kind: GraphqlError.denied) =>
    'Your account cannot access this action.',
  GraphqlFailure(kind: GraphqlError.connection || GraphqlError.timeout) =>
    'Connection interrupted. Refresh to check the latest status.',
  OperationRejected(:final status) =>
    'The request ended with status ${_label(status)}.',
  _ => fallback,
};
