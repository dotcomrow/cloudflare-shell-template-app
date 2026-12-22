import 'package:material_ui/material_ui.dart';
import 'package:suncoast_internal_apps/suncoast_internal_apps.dart';
import 'package:suncoast_internal_runtime/suncoast_internal_runtime.dart';
import 'package:suncoast_module_contract/suncoast_module_contract.dart';
import 'package:suncoast_ui/suncoast_ui.dart';

import 'systems_service.dart';

class InternalOverview extends StatefulWidget {
  const InternalOverview({super.key, required this.services});

  final ModuleServices services;

  @override
  State<InternalOverview> createState() => _InternalOverviewState();
}

class _InternalOverviewState extends State<InternalOverview> {
  late Future<_Overview> _snapshot = _load();

  Future<_Overview> _load() async {
    final services = widget.services;
    final apps = _capture(InternalPlatform(services).loadApps());
    final runtime = _capture(RuntimeStatus(services).summary());
    final systems = _capture(SystemsService(services).list());
    return _Overview(await apps, await runtime, await systems);
  }

  @override
  Widget build(BuildContext context) {
    final layout = SuncoastLayout.of(context);
    return Center(
      child: ConstrainedBox(
        constraints: BoxConstraints(maxWidth: layout.contentWidth),
        child: FutureBuilder<_Overview>(
          future: _snapshot,
          builder: (context, state) {
            final overview = state.data;
            final loading = state.connectionState != ConnectionState.done;
            final apps = overview?.apps;
            final runtime = overview?.runtime;
            final systems = overview?.systems;
            final enabled = runtime?.checks.where((check) => check.enabled);
            final recent =
                [
                  for (final app in apps ?? const <AppRecord>[])
                    if (app.lastDeployedAt != null) app,
                ]..sort(
                  (left, right) =>
                      right.lastDeployedAt!.compareTo(left.lastDeployedAt!),
                );
            return ListView(
              padding: EdgeInsets.all(layout.pagePadding),
              children: [
                Align(
                  alignment: Alignment.centerRight,
                  child: TextButton.icon(
                    onPressed: loading
                        ? null
                        : () => setState(() => _snapshot = _load()),
                    icon: const Icon(Icons.refresh),
                    label: const Text('Refresh overview'),
                  ),
                ),
                if (loading) const LinearProgressIndicator(),
                if (state.hasError)
                  const Text('Could not refresh the overview.'),
                if (overview != null) ...[
                  _OverviewTile(
                    title: 'Apps',
                    value: apps == null
                        ? 'Unavailable'
                        : '${apps.length} managed',
                    detail: apps == null
                        ? null
                        : '${apps.where((app) => app.status == 'deployed').length} deployed',
                  ),
                  _OverviewTile(
                    title: 'Runtime',
                    value: enabled == null
                        ? 'Unavailable'
                        : '${enabled.length} enabled checks',
                    detail: enabled == null
                        ? null
                        : '${enabled.where((check) => check.severity == 'healthy').length} healthy · '
                              '${enabled.where((check) => check.severity == 'warning').length} warning · '
                              '${enabled.where((check) => check.severity == 'critical').length} critical',
                  ),
                  _OverviewTile(
                    title: 'Systems',
                    value: systems == null
                        ? 'Unavailable'
                        : '${systems.length} monitored',
                  ),
                  const SizedBox(height: 16),
                  Text(
                    'Recent deployments',
                    style: Theme.of(context).textTheme.titleLarge,
                  ),
                  if (apps == null)
                    const Padding(
                      padding: EdgeInsets.symmetric(vertical: 8),
                      child: Text('Deployment history is unavailable.'),
                    )
                  else if (recent.isEmpty)
                    const Padding(
                      padding: EdgeInsets.symmetric(vertical: 8),
                      child: Text('No recent deployments.'),
                    )
                  else
                    for (final app in recent.take(8))
                      ListTile(
                        title: Text(app.name),
                        subtitle: Text(
                          MaterialLocalizations.of(context)
                              .formatMediumDate(app.lastDeployedAt!.toLocal()),
                        ),
                      ),
                ],
              ],
            );
          },
        ),
      ),
    );
  }
}

Future<T?> _capture<T>(Future<T> request) async {
  try {
    return await request;
  } on GraphqlFailure {
    return null;
  }
}

final class _Overview {
  const _Overview(this.apps, this.runtime, this.systems);

  final List<AppRecord>? apps;
  final RuntimeSnapshot? runtime;
  final List<MonitoredSystem>? systems;
}

class _OverviewTile extends StatelessWidget {
  const _OverviewTile({required this.title, required this.value, this.detail});

  final String title;
  final String value;
  final String? detail;

  @override
  Widget build(BuildContext context) => Card(
    child: Padding(
      padding: const EdgeInsets.all(16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(title, style: Theme.of(context).textTheme.titleMedium),
          Text(value),
          if (detail case final text?) Text(text),
        ],
      ),
    ),
  );
}
