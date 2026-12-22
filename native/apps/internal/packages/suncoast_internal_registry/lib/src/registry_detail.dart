part of '../suncoast_internal_registry.dart';

class _RegistryDetail extends StatefulWidget {
  const _RegistryDetail({
    required this.services,
    required this.collection,
    required this.registryKey,
  });

  final ModuleServices services;
  final RegistryCollection collection;
  final String registryKey;

  @override
  State<_RegistryDetail> createState() => _RegistryDetailState();
}

class _RegistryDetailState extends State<_RegistryDetail> {
  static const _pageSize = 10;
  late Future<Map<String, dynamic>> _detail = _load();
  OperationTracking? _tracking;
  int _offset = 0;

  bool get _isModule => widget.collection == RegistryCollection.modules;

  Future<Map<String, dynamic>> _load() {
    _tracking?.close();
    final tracking = OperationTracking();
    _tracking = tracking;
    return PlatformOperations(widget.services).submit(
      command: InternalCommands.registryDetail,
      resourceId: widget.registryKey,
      resourceName: widget.registryKey,
      payload: {
        'collection': widget.collection.key,
        'key': widget.registryKey,
        if (_isModule) 'offset': _offset,
      },
      tracking: tracking,
    );
  }

  void _showPage(int offset) => setState(() {
    _offset = offset;
    _detail = _load();
  });

  @override
  void dispose() {
    _tracking?.close();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(title: Text(widget.registryKey)),
    body: SafeArea(
      child: Center(
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 820),
          child: FutureBuilder<Map<String, dynamic>>(
            future: _detail,
            builder: (context, state) {
              final loading = state.connectionState != ConnectionState.done;
              final data = state.data;
              return ListView(
                padding: const EdgeInsets.all(16),
                children: [
                  Align(
                    alignment: AlignmentDirectional.centerEnd,
                    child: TextButton.icon(
                      onPressed: loading ? null : () => _showPage(_offset),
                      icon: const Icon(Icons.refresh),
                      label: const Text('Refresh'),
                    ),
                  ),
                  if (loading)
                    const LinearProgressIndicator(
                      semanticsLabel: 'Loading registry details',
                    )
                  else if (state.hasError || data == null)
                    const Text('Unable to load registry details.')
                  else if (_isModule)
                    ..._releases(context, data)
                  else
                    ..._registration(context, data['item']),
                ],
              );
            },
          ),
        ),
      ),
    ),
  );

  List<Widget> _registration(BuildContext context, Object? item) {
    if (item is! Map<String, dynamic> || item['slug'] != widget.registryKey) {
      return const [Text('Unable to read the Auth app registration.')];
    }
    final display = item['display_name'];
    final urls = item['base_urls'];
    return [
      if (display is String)
        Text(display, style: Theme.of(context).textTheme.headlineSmall),
      if (item['enabled'] case final bool enabled)
        Text(enabled ? 'Enabled' : 'Disabled'),
      if (item['module_key'] case final String module)
        _DetailField('Owning MFE', module),
      if (item['base_url'] case final String url)
        _DetailField('Primary application URL', url),
      if (urls is List)
        for (final url in urls.whereType<String>())
          if (url != item['base_url']) _DetailField('Additional URL', url),
    ];
  }

  List<Widget> _releases(BuildContext context, Map<String, dynamic> data) {
    final versions = data['versions'];
    if (versions is! List) {
      return const [Text('Unable to read the release history.')];
    }
    return [
      Text('Release history', style: Theme.of(context).textTheme.headlineSmall),
      if (versions.isEmpty) const Text('No releases found.'),
      for (final row in versions.whereType<Map<String, dynamic>>())
        if (row['module_version'] case final String version)
          Card(
            child: ListTile(
              title: Text(version),
              subtitle: Text(
                [
                  if (row['channel'] == 'preview') 'Preview',
                  if (row['channel'] == 'prod') 'Production',
                  if (row['published_at'] case final String timestamp)
                    if (DateTime.tryParse(timestamp) case final DateTime date)
                      MaterialLocalizations.of(context)
                          .formatShortDate(date.toLocal()),
                ].join(' · '),
              ),
            ),
          ),
      Wrap(
        spacing: 12,
        children: [
          TextButton(
            onPressed: _offset > 0
                ? () => _showPage(_offset - _pageSize)
                : null,
            child: const Text('Previous releases'),
          ),
          TextButton(
            onPressed: data['has_more'] == true
                ? () => _showPage(_offset + _pageSize)
                : null,
            child: const Text('More releases'),
          ),
        ],
      ),
    ];
  }
}

class _DetailField extends StatelessWidget {
  const _DetailField(this.label, this.value);

  final String label;
  final String value;

  @override
  Widget build(BuildContext context) => ListTile(
    contentPadding: EdgeInsets.zero,
    title: Text(label),
    subtitle: SelectableText(value),
  );
}
