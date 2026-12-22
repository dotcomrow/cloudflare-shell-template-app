import 'dart:async';

import 'package:material_ui/material_ui.dart';
import 'package:suncoast_ui/suncoast_ui.dart';
import 'package:url_launcher/url_launcher.dart';

import 'package:suncoast_module_contract/suncoast_module_contract.dart';

import 'platform.dart';
import 'presentation.dart';

class AndroidStoreReleases extends StatefulWidget {
  const AndroidStoreReleases({
    super.key,
    required this.app,
    required this.platform,
  });

  final AppRecord app;
  final InternalPlatform platform;

  @override
  State<AndroidStoreReleases> createState() => _AndroidStoreReleasesState();
}

class _AndroidStoreReleasesState extends State<AndroidStoreReleases> {
  static const _maxHistoryRefreshes = 60;
  final _tracking = OperationTracking();
  int _historyRefreshesRemaining = _maxHistoryRefreshes;
  Timer? _historyRefresh;
  List<StoreRun> _runs = const [];
  bool _working = false;
  bool _receivedHistory = false;
  String? _pendingReceipt;
  String? _notice;
  String? _error;

  bool get _canSubmit =>
      _receivedHistory &&
      !_working &&
      _pendingReceipt == null &&
      !_runs.any((run) => run.active);

  @override
  void initState() {
    super.initState();
    unawaited(_request(StoreMode.list));
  }

  @override
  void dispose() {
    _historyRefresh?.cancel();
    _tracking.close();
    super.dispose();
  }

  Future<void> _request(StoreMode mode, {bool autoRefresh = false}) async {
    if (_working || (mode != StoreMode.list && !_canSubmit)) return;
    return _run(
      () => widget.platform.storeReleases(widget.app, mode, _tracking),
      started: mode != StoreMode.list,
      autoRefresh: autoRefresh,
    );
  }

  Future<void> _run(
    Future<List<StoreRun>> Function() request, {
    required bool started,
    bool autoRefresh = false,
  }) async {
    _historyRefresh?.cancel();
    if (!autoRefresh) _historyRefreshesRemaining = _maxHistoryRefreshes;
    setState(() {
      _working = true;
      _notice = null;
      _error = null;
    });
    try {
      final runs = await request();
      if (!mounted) return;
      setState(() {
        _runs = runs;
        _receivedHistory = true;
        _pendingReceipt = null;
        if (started) {
          _notice = 'Workflow started. Build history refreshes while it runs.';
        }
      });
    } on OperationPending catch (pending) {
      if (mounted) {
        setState(() {
          _pendingReceipt = pending.requestId;
          _notice = 'The store request is still awaiting a receipt.';
        });
      }
    } catch (error) {
      if (mounted) {
        setState(() {
          _receivedHistory = false;
          _pendingReceipt = null;
          _error = appActionError(
            error,
            'The Android store request could not be completed. Refresh history.',
          );
        });
      }
    } finally {
      if (mounted) {
        setState(() => _working = false);
        if (_historyRefreshesRemaining > 0 &&
            _pendingReceipt == null &&
            _runs.any((run) => run.active)) {
          _historyRefreshesRemaining--;
          _historyRefresh = Timer(
            const Duration(seconds: 30),
            () => unawaited(_request(StoreMode.list, autoRefresh: true)),
          );
        }
      }
    }
  }

  Future<void> _publish() async {
    if (!await confirmSuncoastAction(
      context,
      title: 'Submit to Internal testing?',
      message: 'Publish a Google Play update for Suncoast Internal Preview. Enrolled internal testers can receive the update.',
      action: 'Submit to Internal testing',
    )) {
      return;
    }
    if (mounted) await _request(StoreMode.upload);
  }

  Future<void> _open(Uri url) async {
    try {
      if (await launchUrl(url, mode: LaunchMode.externalApplication)) return;
    } catch (_) {
      // Keep the release visible when the operating system cannot open the link.
    }
    if (mounted) {
      ScaffoldMessenger.of(
        context,
      ).showSnackBar(const SnackBar(content: Text('Could not open GitHub.')));
    }
  }

  Widget _runCard(StoreRun run) => Card(
    child: Padding(
      padding: const EdgeInsets.all(12),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(switch (run.mode) {
            StoreMode.build => 'Unsigned bundle',
            StoreMode.sign => 'Signed bundle',
            StoreMode.upload => 'Internal testing upload',
            StoreMode.list => 'Build',
          }, style: Theme.of(context).textTheme.titleSmall),
          Text(
            'Build ${run.id}${run.createdAt == null ? '' : ' · ${shortTime(context, run.createdAt!)}'}',
          ),
          operationStatus(run.conclusion ?? run.status),
          Wrap(
            spacing: 8,
            children: [
              TextButton(
                onPressed: () => _open(run.url),
                child: const Text('View build on GitHub'),
              ),
              if (run.canDownload)
                TextButton(
                  onPressed: () =>
                      _open(run.url.replace(fragment: 'artifacts')),
                  child: const Text('Download bundle'),
                ),
            ],
          ),
        ],
      ),
    ),
  );

  @override
  Widget build(BuildContext context) {
    final receipt = _pendingReceipt;
    return Scaffold(
      appBar: AppBar(title: const Text('Android releases')),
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
                  'Google Play Internal testing',
                  style: Theme.of(context).textTheme.headlineSmall,
                ),
                const Text('Suncoast Internal Preview'),
                const SizedBox(height: 16),
                Wrap(
                  spacing: 8,
                  runSpacing: 8,
                  children: [
                    OutlinedButton(
                      onPressed: _canSubmit
                          ? () => _request(StoreMode.build)
                          : null,
                      child: const Text('Build unsigned bundle'),
                    ),
                    OutlinedButton(
                      onPressed: _canSubmit
                          ? () => _request(StoreMode.sign)
                          : null,
                      child: const Text('Build signed bundle'),
                    ),
                    FilledButton(
                      onPressed: _canSubmit ? _publish : null,
                      child: const Text('Submit to Internal testing'),
                    ),
                  ],
                ),
                const Divider(height: 32),
                Text(
                  'Build history',
                  style: Theme.of(context).textTheme.titleMedium,
                ),
                Align(
                  alignment: AlignmentDirectional.centerStart,
                  child: receipt == null
                      ? TextButton.icon(
                          onPressed: _working
                              ? null
                              : () => _request(StoreMode.list),
                          icon: const Icon(Icons.refresh),
                          label: const Text('Refresh history'),
                        )
                      : TextButton(
                          onPressed: _working
                              ? null
                              : () => _run(
                                  () async => StoreRun.parseList(
                                    await PlatformOperations(
                                      widget.platform.services,
                                    ).waitForResult(receipt, _tracking),
                                  ),
                                  started: false,
                                ),
                          child: const Text('Check request status'),
                        ),
                ),
                if (_working)
                  const LinearProgressIndicator(
                    semanticsLabel: 'Waiting for store request',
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
                if (_receivedHistory && _runs.isEmpty)
                  const ListTile(title: Text('No Android builds yet.')),
                if (_runs.isNotEmpty) _runCard(_runs.first),
                if (_runs.length > 1)
                  ExpansionTile(
                    title: Text('Earlier builds (${_runs.length - 1})'),
                    children: [for (final run in _runs.skip(1)) _runCard(run)],
                  ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
