import 'package:material_ui/material_ui.dart';

import 'package:suncoast_module_contract/suncoast_module_contract.dart';
import 'package:suncoast_ui/suncoast_ui.dart';

import 'app_configuration.dart';
import 'app_editor.dart';
import 'deployment_controls.dart';
import 'organization_editor.dart';
import 'platform.dart';
import 'presentation.dart';
import 'store_releases.dart';

class InternalOrganizations extends StatefulWidget {
  const InternalOrganizations({super.key, required this.services});

  final ModuleServices services;

  @override
  State<InternalOrganizations> createState() => _InternalOrganizationsState();
}

class _InternalOrganizationsState extends State<InternalOrganizations> {
  final _inventory = GlobalKey<_InventoryState<AppOrganization>>();
  late final _platform = InternalPlatform(widget.services);

  Future<void> _openEditor([AppOrganization? organization]) async {
    final saved = await Navigator.of(context).push<bool>(
      MaterialPageRoute(
        builder: (_) =>
            OrganizationEditor(platform: _platform, organization: organization),
      ),
    );
    if (!mounted || saved != true) return;
    ScaffoldMessenger.of(context)
        .showSnackBar(const SnackBar(content: Text('Organization saved.')));
    await _inventory.currentState?._refresh();
  }

  @override
  Widget build(BuildContext context) => _Inventory<AppOrganization>(
    key: _inventory,
    load: _platform.loadAppOrganizations,
    empty: 'No organizations available.',
    failure: 'Organizations could not be loaded.',
    action: FilledButton.icon(
      onPressed: _openEditor,
      icon: const Icon(Icons.add),
      label: const Text('Create organization'),
    ),
    rows: (organizations) => [
      for (final organization in organizations)
        Card(
          child: ListTile(
            title: Text(organization.name),
            subtitle: Text('${organization.key} · ${organization.domain}'),
            trailing: const Icon(Icons.chevron_right),
            onTap: () => _openEditor(organization),
          ),
        ),
    ],
  );
}

class InternalApps extends StatefulWidget {
  const InternalApps({super.key, required this.services});

  final ModuleServices services;

  @override
  State<InternalApps> createState() => _InternalAppsState();
}

class _InternalAppsState extends State<InternalApps> {
  final _inventory = GlobalKey<_InventoryState<AppRecord>>();
  late final _platform = InternalPlatform(widget.services);

  Future<void> _createApp() async {
    final saved = await Navigator.of(context).push<AppRecord>(
      MaterialPageRoute(builder: (_) => AppEditor(platform: _platform)),
    );
    if (mounted && saved != null) await _inventory.currentState?._refresh();
  }

  @override
  Widget build(BuildContext context) => _Inventory<AppRecord>(
    key: _inventory,
    load: _platform.loadApps,
    empty: 'No apps available.',
    failure: 'Apps could not be loaded.',
    action: FilledButton.icon(
      onPressed: _createApp,
      icon: const Icon(Icons.add),
      label: const Text('Create app'),
    ),
    rows: (apps) => [
      for (final app in apps)
        Card(
          child: ListTile(
            title: Text(app.name),
            subtitle: Text([app.key, statusLabel(app.status)].join(' · ')),
            trailing: const Icon(Icons.chevron_right),
            onTap: () => Navigator.of(context).push<void>(
              MaterialPageRoute(
                builder: (_) => _AppDetails(
                  app: app,
                  platform: _platform,
                  onSaved: () => _inventory.currentState?._refresh(),
                ),
              ),
            ),
          ),
        ),
    ],
  );
}

class _AppDetails extends StatefulWidget {
  const _AppDetails({
    required this.app,
    required this.platform,
    required this.onSaved,
  });

  final AppRecord app;
  final InternalPlatform platform;
  final VoidCallback onSaved;

  @override
  State<_AppDetails> createState() => _AppDetailsState();
}

class _AppDetailsState extends State<_AppDetails> {
  late AppRecord app = widget.app;

  Future<void> _editApp() async {
    final saved = await Navigator.of(context).push<AppRecord>(
      MaterialPageRoute(
        builder: (_) => AppEditor(platform: widget.platform, app: app),
      ),
    );
    if (!mounted || saved == null) return;
    setState(() => app = saved);
    widget.onSaved();
  }

  @override
  Widget build(BuildContext context) {
    final platform = widget.platform;
    final details = [
      ListTile(title: const Text('App key'), subtitle: Text(app.key)),
      if (app.realm.isNotEmpty)
        ListTile(title: const Text('Realm'), subtitle: Text(app.realm)),
      ListTile(
        title: const Text('Deployment status'),
        subtitle: Text(statusLabel(app.status)),
      ),
      if (app.version.isNotEmpty)
        ListTile(
          title: const Text('Deployed version'),
          subtitle: SelectableText(app.version),
        ),
      if (app.lastDeployedAt case final time?)
        ListTile(
          title: const Text('Last deployed'),
          subtitle: Text(shortTime(context, time)),
        ),
    ];

    return Scaffold(
      appBar: AppBar(title: Text(app.name)),
      body: SafeArea(
        child: _Inventory<DeploymentRecord>(
          heading: [
            ...details,
            if (app.id.isNotEmpty)
              ListTile(
                enabled: !app.busy,
                leading: const Icon(Icons.edit_outlined),
                title: const Text('Edit app'),
                subtitle: app.busy
                    ? const Text('Available when deployment finishes')
                    : null,
                trailing: const Icon(Icons.chevron_right),
                onTap: app.busy ? null : _editApp,
              ),
            if (app.id.isNotEmpty)
              ListTile(
                leading: const Icon(Icons.rocket_launch_outlined),
                title: const Text('Deployment controls'),
                trailing: const Icon(Icons.chevron_right),
                onTap: () => Navigator.of(context).push<void>(
                  MaterialPageRoute(
                    builder: (_) =>
                        DeploymentControls(app: app, platform: platform),
                  ),
                ),
              ),
            if (app.supportsStoreReleases)
              ListTile(
                leading: const Icon(Icons.storefront_outlined),
                title: const Text('Android releases'),
                trailing: const Icon(Icons.chevron_right),
                onTap: () => Navigator.of(context).push<void>(
                  MaterialPageRoute(
                    builder: (_) =>
                        AndroidStoreReleases(app: app, platform: platform),
                  ),
                ),
              ),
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
                title: Text(statusLabel(operation.type)),
                subtitle: Text(
                  [
                    statusLabel(operation.status),
                    if (operation.date case final time?)
                      shortTime(context, time),
                  ].join(' · '),
                ),
              ),
          ],
        ),
      ),
    );
  }
}

/// Keep the current records visible when a refresh is slow or fails.
class _Inventory<T> extends StatefulWidget {
  const _Inventory({
    super.key,
    required this.load,
    required this.empty,
    required this.failure,
    required this.rows,
    this.heading = const [],
    this.action,
  });

  final Future<List<T>> Function() load;
  final String empty;
  final String failure;
  final List<Widget> Function(List<T>) rows;
  final List<Widget> heading;
  final Widget? action;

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
        constraints: BoxConstraints(
          maxWidth: SuncoastLayout.of(context).contentWidth,
        ),
        child: RefreshIndicator(
          onRefresh: _refresh,
          child: ListView(
            physics: const AlwaysScrollableScrollPhysics(),
            padding: EdgeInsets.all(SuncoastLayout.of(context).pagePadding),
            children: [
              ...widget.heading,
              Align(
                alignment: AlignmentDirectional.centerEnd,
                child: Wrap(
                  spacing: 8,
                  crossAxisAlignment: WrapCrossAlignment.center,
                  children: [
                    TextButton.icon(
                      onPressed: _loading ? null : _refresh,
                      icon: const Icon(Icons.refresh),
                      label: Text(error == null ? 'Refresh' : 'Retry'),
                    ),
                    ?widget.action,
                  ],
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
