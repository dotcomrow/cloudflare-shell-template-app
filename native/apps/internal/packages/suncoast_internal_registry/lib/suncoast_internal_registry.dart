import 'package:material_ui/material_ui.dart';
import 'package:suncoast_internal_operations/suncoast_internal_operations.dart';
import 'package:suncoast_module_contract/suncoast_module_contract.dart';

part 'src/auth_registration_editor.dart';
part 'src/registry_detail.dart';

enum RegistryCollection {
  authApps('auth-apps', 'Auth apps', {
    'all': 'All apps',
    'enabled': 'Enabled',
    'disabled': 'Disabled',
  }),
  modules('modules', 'MFEs', {
    'all': 'All channels',
    'preview': 'Preview',
    'prod': 'Production',
  });

  const RegistryCollection(this.key, this.label, this.filters);

  final String key;
  final String label;
  final Map<String, String> filters;
}

class InternalRegistry extends StatefulWidget {
  const InternalRegistry({
    super.key,
    required this.services,
    required this.collection,
    this.showPreviewRegistry = false,
  });

  final ModuleServices services;
  final RegistryCollection collection;
  final bool showPreviewRegistry;

  @override
  State<InternalRegistry> createState() => _InternalRegistryState();
}

class _InternalRegistryState extends State<InternalRegistry> {
  static const _pageSize = 20;
  final _search = TextEditingController();
  OperationTracking? _tracking;
  late Future<Map<String, dynamic>> _page = _load();
  bool _previewRegistry = false;
  String _filter = 'all';
  String _query = '';
  int _offset = 0;

  bool get _isModules => widget.collection == RegistryCollection.modules;

  Future<Map<String, dynamic>> _load() {
    _tracking?.close();
    final tracking = OperationTracking();
    _tracking = tracking;
    return PlatformOperations(widget.services).submit(
      command: _previewRegistry
          ? InternalCommands.registryPreviewInventory
          : InternalCommands.registryInventory,
      resourceId: widget.collection.key,
      resourceName: widget.collection.label,
      payload: {
        'collection': widget.collection.key,
        'filter': _filter,
        'query': _query,
        'limit': _pageSize,
        'offset': _offset,
      },
      tracking: tracking,
    );
  }

  void _showPage(int offset) {
    setState(() {
      _offset = offset;
      _page = _load();
    });
  }

  void _runSearch() {
    _query = _search.text.trim();
    _showPage(0);
  }

  @override
  void didUpdateWidget(InternalRegistry oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.collection != widget.collection) {
      _filter = 'all';
      _query = '';
      _search.clear();
      _offset = 0;
      _page = _load();
    }
  }

  @override
  void dispose() {
    _tracking?.close();
    _search.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => Center(
    child: ConstrainedBox(
      constraints: const BoxConstraints(maxWidth: 820),
      child: FutureBuilder<Map<String, dynamic>>(
        future: _page,
        builder: (context, state) {
          final loading = state.connectionState != ConnectionState.done;
          final data = state.data;
          final rawItems = data?['items'];
          final total = data?['total'];
          final items = rawItems is List
              ? rawItems.whereType<Map<String, dynamic>>().toList()
              : const <Map<String, dynamic>>[];
          return ListView(
            padding: const EdgeInsets.all(16),
            children: [
              if (widget.showPreviewRegistry)
                Align(
                  alignment: AlignmentDirectional.centerStart,
                  child: FilterChip(
                    label: const Text('Preview registry'),
                    selected: _previewRegistry,
                    onSelected: (selected) {
                      _previewRegistry = selected;
                      _filter = 'all';
                      _showPage(0);
                    },
                  ),
                ),
              if (_isModules)
                TextField(
                  controller: _search,
                  maxLength: 120,
                  textInputAction: TextInputAction.search,
                  decoration: InputDecoration(
                    labelText: 'Search MFEs',
                    counterText: '',
                    suffixIcon: IconButton(
                      tooltip: 'Search',
                      icon: const Icon(Icons.search),
                      onPressed: _runSearch,
                    ),
                  ),
                  onSubmitted: (_) => _runSearch(),
                ),
              Wrap(
                spacing: 8,
                crossAxisAlignment: WrapCrossAlignment.center,
                children: [
                  for (final filter in widget.collection.filters.entries)
                    ChoiceChip(
                      label: Text(filter.value),
                      selected: _filter == filter.key,
                      onSelected: (selected) {
                        if (!selected) return;
                        _filter = filter.key;
                        _showPage(0);
                      },
                    ),
                  IconButton(
                    tooltip: 'Refresh',
                    onPressed: loading ? null : () => _showPage(_offset),
                    icon: const Icon(Icons.refresh),
                  ),
                ],
              ),
              if (loading)
                const LinearProgressIndicator(
                  semanticsLabel: 'Loading registry',
                )
              else if (state.error case final error?)
                Text(
                  error is GraphqlFailure && error.kind == GraphqlError.denied
                      ? 'You do not have access to the registry.'
                      : 'Unable to load the registry. Try refreshing.',
                )
              else if (rawItems is! List || total is! int)
                const Text('Unable to read the registry response.')
              else if (items.isEmpty)
                Text(_isModules ? 'No MFEs found.' : 'No Auth apps found.')
              else ...[
                Text('${_offset + 1}–${_offset + items.length} of $total'),
                for (final item in items)
                  Card(child: _isModules ? _module(item) : _authApp(item)),
              ],
              if (!loading && (_offset > 0 || data?['has_more'] == true))
                Wrap(
                  spacing: 12,
                  children: [
                    TextButton(
                      onPressed: _offset == 0
                          ? null
                          : () => _showPage(_offset - _pageSize),
                      child: const Text('Previous'),
                    ),
                    TextButton(
                      onPressed: data?['has_more'] == true
                          ? () => _showPage(_offset + _pageSize)
                          : null,
                      child: const Text('Next'),
                    ),
                  ],
                ),
            ],
          );
        },
      ),
    ),
  );

  void _openDetail(Object? key) {
    if (key is! String || key.isEmpty) return;
    Navigator.of(context).push<void>(
      MaterialPageRoute(
        builder: (_) => _RegistryDetail(
          services: widget.services,
          collection: widget.collection,
          registryKey: key,
          previewRegistry: _previewRegistry,
        ),
      ),
    );
  }

  Widget _module(Map<String, dynamic> item) => ListTile(
    onTap: () => _openDetail(item['module_key']),
    trailing: const Icon(Icons.chevron_right),
    title: Text(_text(item['module_key'], 'MFE')),
    subtitle: Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        if (item['provider'] case final String provider) Text(provider),
        if (item['component_type'] case final String type) Text(type),
        Text("Preview ${_text(item['latest_version_preview'], '—')}"),
        Text("Production ${_text(item['latest_version_prod'], '—')}"),
      ],
    ),
  );

  Widget _authApp(Map<String, dynamic> item) => ListTile(
    onTap: () => _openDetail(item['slug']),
    trailing: const Icon(Icons.chevron_right),
    title: Text(_text(item['display_name'], _text(item['slug'], 'Auth app'))),
    subtitle: Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        if (item['slug'] case final String slug) Text(slug),
        if (item['enabled'] case final bool enabled)
          Text(enabled ? 'Enabled' : 'Disabled'),
        if (item['module_key'] case final String moduleKey) Text(moduleKey),
      ],
    ),
  );

  String _text(Object? value, String fallback) =>
      value is String && value.trim().isNotEmpty ? value : fallback;
}
