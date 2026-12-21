import 'package:material_ui/material_ui.dart';

import 'package:suncoast_module_contract/suncoast_module_contract.dart';

import 'platform.dart';

class InternalApps extends StatelessWidget {
  const InternalApps({super.key, required this.services});

  final ModuleServices services;

  @override
  Widget build(BuildContext context) => _Inventory<AppRecord>(
    load: InternalPlatform(services).loadApps,
    empty: 'No apps available.',
    failure: 'Apps could not be loaded.',
    rows: (apps) => [
      for (final app in apps)
        Card(
          child: ListTile(
            title: Text(app.name),
            subtitle: Text([app.key, _label(app.status)].join(' · ')),
            trailing: const Icon(Icons.chevron_right),
            onTap: () => Navigator.of(context).push<void>(
              MaterialPageRoute(
                builder: (_) =>
                    _AppDetails(app: app, platform: InternalPlatform(services)),
              ),
            ),
          ),
        ),
    ],
  );
}

class _AppDetails extends StatelessWidget {
  const _AppDetails({required this.app, required this.platform});

  final AppRecord app;
  final InternalPlatform platform;

  @override
  Widget build(BuildContext context) {
    final details = [
      ListTile(title: const Text('App key'), subtitle: Text(app.key)),
      if (app.realm.isNotEmpty)
        ListTile(title: const Text('Realm'), subtitle: Text(app.realm)),
      ListTile(
        title: const Text('Deployment status'),
        subtitle: Text(_label(app.status)),
      ),
      if (app.version.isNotEmpty)
        ListTile(
          title: const Text('Deployed version'),
          subtitle: SelectableText(app.version),
        ),
      if (app.lastDeployedAt case final time?)
        ListTile(
          title: const Text('Last deployed'),
          subtitle: Text(_formatTime(context, time)),
        ),
    ];

    return Scaffold(
      appBar: AppBar(title: Text(app.name)),
      body: SafeArea(
        child: _Inventory<DeploymentRecord>(
          heading: [
            ...details,
            const Divider(),
            ListTile(
              title: Text(
                'Deployment history',
                style: Theme.of(context).textTheme.titleMedium,
              ),
            ),
          ],
          load: app.id.isEmpty
              ? () async => const []
              : () => platform.loadDeployments(app.id),
          empty: 'No deployments to show.',
          failure: 'Deployment history could not be loaded.',
          rows: (operations) => [
            for (final operation in operations)
              ListTile(
                title: Text(_label(operation.type)),
                subtitle: Text(
                  [
                    _label(operation.status),
                    if (operation.date case final time?)
                      _formatTime(context, time),
                  ].join(' · '),
                ),
              ),
          ],
        ),
      ),
    );
  }
}

String _label(String value) {
  final text = value.replaceAll(RegExp(r'[_-]+'), ' ').trim();
  return text.isEmpty ? value : '${text[0].toUpperCase()}${text.substring(1)}';
}

String _formatTime(BuildContext context, DateTime date) {
  final local = date.toLocal();
  final format = MaterialLocalizations.of(context);
  return '${format.formatMediumDate(local)}, '
      '${format.formatTimeOfDay(TimeOfDay.fromDateTime(local))}';
}

/// Keep the current records visible when a refresh is slow or fails.
class _Inventory<T> extends StatefulWidget {
  const _Inventory({
    required this.load,
    required this.empty,
    required this.failure,
    required this.rows,
    this.heading = const [],
  });

  final Future<List<T>> Function() load;
  final String empty;
  final String failure;
  final List<Widget> Function(List<T>) rows;
  final List<Widget> heading;

  @override
  State<_Inventory<T>> createState() => _InventoryState<T>();
}

class _InventoryState<T> extends State<_Inventory<T>> {
  List<T>? _records;
  Object? _error;
  bool _loading = true;

  @override
  void initState() {
    super.initState();
    _fetch();
  }

  Future<void> _refresh() async {
    if (_loading) return;
    setState(() {
      _loading = true;
      _error = null;
    });
    await _fetch();
  }

  Future<void> _fetch() async {
    try {
      final records = await widget.load();
      if (mounted) setState(() => _records = records);
    } catch (error) {
      if (mounted) setState(() => _error = error);
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final error = _error;
    final records = _records;
    return Align(
      alignment: Alignment.topCenter,
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 820),
        child: RefreshIndicator(
          onRefresh: _refresh,
          child: ListView(
            physics: const AlwaysScrollableScrollPhysics(),
            padding: const EdgeInsets.all(16),
            children: [
              ...widget.heading,
              Align(
                alignment: AlignmentDirectional.centerEnd,
                child: TextButton.icon(
                  onPressed: _loading ? null : _refresh,
                  icon: const Icon(Icons.refresh),
                  label: Text(error == null ? 'Refresh' : 'Retry'),
                ),
              ),
              if (_loading)
                const LinearProgressIndicator(semanticsLabel: 'Loading'),
              if (error != null)
                Semantics(
                  liveRegion: true,
                  child: ListTile(
                    title: Text(switch (error) {
                      GraphqlFailure(kind: GraphqlError.session) =>
                        'Sign out and sign in again to continue.',
                      GraphqlFailure(kind: GraphqlError.connection) =>
                        'Connection interrupted. Try again.',
                      GraphqlFailure(kind: GraphqlError.timeout) =>
                        'The service took too long to respond. Try again.',
                      _ => widget.failure,
                    }),
                  ),
                ),
              if (records != null) ...[
                if (records.isEmpty && error == null && !_loading)
                  ListTile(title: Text(widget.empty)),
                ...widget.rows(records),
              ],
            ],
          ),
        ),
      ),
    );
  }
}
