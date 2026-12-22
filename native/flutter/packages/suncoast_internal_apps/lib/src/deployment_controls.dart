import 'dart:async';

import 'package:material_ui/material_ui.dart';
import 'package:suncoast_ui/suncoast_ui.dart';

import 'package:suncoast_module_contract/suncoast_module_contract.dart';

import 'platform.dart';
import 'presentation.dart';

class DeploymentControls extends StatefulWidget {
  const DeploymentControls({
    super.key,
    required this.app,
    required this.platform,
  });

  final AppRecord app;
  final InternalPlatform platform;

  @override
  State<DeploymentControls> createState() => _DeploymentControlsState();
}

class _DeploymentControlsState extends State<DeploymentControls> {
  late AppRecord _app = widget.app;
  List<DeploymentRecord> _history = const [];
  Timer? _poll;
  final _tracking = OperationTracking();
  var _pollsLeft = 75;
  bool _refreshing = false;
  bool _working = false;
  bool _confirmedState = false;
  String? _notice;
  String? _error;
  String? _pendingReceipt;
  String? _queuedDeployment;

  DeploymentRecord? get _active =>
      _history.where((row) => row.active).firstOrNull;
  bool get _busy => _app.busy || _active != null || _queuedDeployment != null;
  bool get _canAct =>
      _confirmedState && !_refreshing && !_working && _pendingReceipt == null;

  @override
  void initState() {
    super.initState();
    unawaited(_refresh());
  }

  @override
  void dispose() {
    _tracking.close();
    _poll?.cancel();
    super.dispose();
  }

  Future<void> _refresh({bool resetBudget = false}) async {
    if (_refreshing || _working) return;
    _poll?.cancel();
    if (resetBudget) _pollsLeft = 75;
    setState(() => _refreshing = true);
    try {
      final (app, history) = await (
        widget.platform.loadApp(widget.app.id),
        widget.platform.loadDeployments(widget.app.id),
      ).wait;
      if (!mounted) return;
      setState(() {
        _app = app;
        _history = history;
        if (history.any((row) => row.id == _queuedDeployment)) {
          _queuedDeployment = null;
        }
        _confirmedState = true;
        _error = null;
      });
    } catch (error) {
      if (!mounted) return;
      setState(() {
        _confirmedState = false;
        _error = appActionError(
          error,
          'Deployment status could not be refreshed.',
        );
      });
    } finally {
      if (mounted) {
        setState(() => _refreshing = false);
        if (_busy && _pollsLeft-- > 0) {
          _poll = Timer(
            const Duration(seconds: 8),
            () => unawaited(_refresh()),
          );
        }
      }
    }
  }

  Future<void> _run(Future<void> Function() request) async {
    if (_working || _refreshing) return;
    _poll?.cancel();
    setState(() {
      _working = true;
      _confirmedState = false;
      _notice = null;
      _error = null;
    });
    var succeeded = false;
    try {
      await request();
      succeeded = true;
    } on OperationPending catch (pending) {
      if (mounted) {
        setState(() {
          _pendingReceipt = pending.requestId;
          _notice = 'The deployment request is still awaiting a receipt.';
        });
      }
    } catch (error) {
      if (mounted) {
        setState(() {
          _pendingReceipt = null;
          _error = appActionError(
            error,
            'The deployment request could not be confirmed. Refresh before trying again.',
          );
        });
      }
    } finally {
      if (mounted) {
        setState(() => _working = false);
        if (succeeded) await _refresh(resetBudget: true);
      }
    }
  }

  Future<void> _deploy() async {
    final app = _app;
    final action = app.needsInitialDeployment ? 'Deploy app' : 'Update app';
    if (!await confirmSuncoastAction(
      context,
      title: '$action?',
      message:
          'Start the platform deployment for ${app.name} (${app.realm}/${app.key}). '
          'The deployment uses the environments configured for this app.',
      action: action,
    )) {
      return;
    }
    if (!mounted ||
        !_canAct ||
        _busy ||
        _app.needsInitialDeployment != app.needsInitialDeployment) {
      return;
    }
    await _run(
      () async => _queued(await widget.platform.deploy(_app, _tracking)),
    );
  }

  void _queued(Map<String, dynamic> result) {
    if (result['ok'] == false || result['operation_id'] is! String) {
      throw const OperationRejected('failed');
    }
    if (!mounted) return;
    setState(() {
      _pendingReceipt = null;
      _queuedDeployment = result['operation_id'] as String;
      _notice = result['duplicate'] == true
          ? 'An existing deployment was found. Tracking its current status.'
          : 'Deployment queued.';
    });
  }

  Future<void> _cancel(DeploymentRecord operation) async {
    if (!await confirmSuncoastAction(
      context,
      title: 'Cancel deployment?',
      message:
          'Request cancellation of the active deployment for ${_app.name}.',
      action: 'Cancel deployment',
    )) {
      return;
    }
    if (!mounted || !_canAct || _active?.id != operation.id) return;
    await _run(() async {
      await widget.platform.cancelDeployment(_app, operation);
      if (mounted) setState(() => _notice = 'Cancellation requested.');
    });
  }

  @override
  Widget build(BuildContext context) {
    final active = _active;
    final pendingReceipt = _pendingReceipt;
    final deployAction = _app.needsInitialDeployment
        ? 'Deploy app'
        : 'Update app';
    return Scaffold(
      appBar: AppBar(title: const Text('Deployments')),
      body: SafeArea(
        child: Center(
          child: ConstrainedBox(
            constraints: BoxConstraints(
              maxWidth: SuncoastLayout.of(context).contentWidth,
            ),
            child: ListView(
              padding: EdgeInsets.all(SuncoastLayout.of(context).pagePadding),
              children: [
                Text(
                  _app.name,
                  style: Theme.of(context).textTheme.headlineSmall,
                ),
                Align(
                  alignment: AlignmentDirectional.centerStart,
                  child: operationStatus(_app.status),
                ),
                Wrap(
                  spacing: 8,
                  runSpacing: 8,
                  children: [
                    FilledButton(
                      onPressed: _canAct && !_busy && _app.status != 'Unknown'
                          ? _deploy
                          : null,
                      child: Text(deployAction),
                    ),
                    if (active != null &&
                        active.isDeployment &&
                        active.id.isNotEmpty)
                      OutlinedButton(
                        onPressed: _canAct ? () => _cancel(active) : null,
                        child: const Text('Cancel deployment'),
                      ),
                    if (pendingReceipt != null)
                      TextButton(
                        onPressed: !_refreshing && !_working
                            ? () => _run(
                                () async => _queued(
                                  await PlatformOperations(
                                    widget.platform.services,
                                  ).waitForResult(pendingReceipt, _tracking),
                                ),
                              )
                            : null,
                        child: const Text('Check request status'),
                      ),
                    TextButton.icon(
                      onPressed: !_refreshing && !_working
                          ? () => _refresh(resetBudget: true)
                          : null,
                      icon: const Icon(Icons.refresh),
                      label: const Text('Refresh status'),
                    ),
                  ],
                ),
                if (_refreshing || _working)
                  LinearProgressIndicator(
                    semanticsLabel: _working
                        ? 'Confirming deployment request'
                        : 'Loading deployment status',
                  ),
                if (_notice case final message?)
                  Semantics(
                    liveRegion: true,
                    child: ListTile(title: Text(message)),
                  ),
                if (_error case final message?)
                  Semantics(
                    liveRegion: true,
                    child: ListTile(title: Text(message)),
                  ),
                const Divider(),
                Text(
                  'Deployment history',
                  style: Theme.of(context).textTheme.titleMedium,
                ),
                if (_history.isEmpty && _confirmedState)
                  const ListTile(title: Text('No deployments to show.')),
                for (final row in _history)
                  ListTile(
                    title: Text(statusLabel(row.type)),
                    subtitle: row.date == null
                        ? null
                        : Text(shortTime(context, row.date!)),
                    trailing: operationStatus(row.status),
                  ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
