import 'package:material_ui/material_ui.dart';
import 'package:suncoast_ui/suncoast_ui.dart';

import 'app_configuration.dart';

import 'package:suncoast_module_contract/suncoast_module_contract.dart';

import 'platform.dart';
import 'presentation.dart';

class AppEditor extends StatefulWidget {
  const AppEditor({super.key, required this.platform, this.app});

  final InternalPlatform platform;
  final AppRecord? app;

  @override
  State<AppEditor> createState() => _AppEditorState();
}

class _AppEditorState extends State<AppEditor> {
  final _draftId = newPlatformId();
  final _tracking = OperationTracking();
  final _text = {
    for (final field in appTextFields) field: TextEditingController(),
  };
  final _edited = <String>{};
  List<AppOrganization> _organizations = const [];
  AppOrganization? _organization;
  AppConfiguration? _existing;
  late Future<void> _load = _loadConfiguration();
  String _realm = 'external';
  String _status = 'draft';
  String _strategy = 'terraform_cloud';
  bool _cacheRefresh = true;
  bool _saving = false;
  String? _error;
  AppRecord? _savedApp;

  bool get _creating => widget.app == null;

  Future<void> _loadConfiguration() async {
    if (widget.app case final app?) {
      final existing = await widget.platform.loadAppConfiguration(app.id);
      if (!mounted) return;
      _existing = existing;
      for (final entry in _text.entries) {
        entry.value.text = existing.input(entry.key);
      }
      _realm = existing.realm;
      _status = existing.status;
      _strategy = existing.strategy;
      _cacheRefresh = existing.cacheRefresh;
    } else {
      final organizations = await widget.platform.loadAppOrganizations();
      if (!mounted) return;
      _organizations = organizations.where((org) => org.active).toList();
      if (_organizations.isNotEmpty) _selectOrganization(_organizations.first);
    }
  }

  void _selectOrganization(AppOrganization organization) {
    _organization = organization;
    if (!_edited.contains('keycloak_realm')) _realm = organization.realm;
    if (!_edited.contains('deployment_strategy')) {
      final strategy = organization.setting([
        'terraform.deploymentStrategy',
        'terraform.deployment_strategy',
      ]);
      _strategy = appStrategies.containsKey(strategy)
          ? strategy
          : 'terraform_cloud';
    }
    final defaults = {
      'template_source_repo': organization.setting([
        'appRepository.repository',
        'app_repository.repository',
        'shellTemplate.repository',
        'shell_template.repository',
        'template.repository',
      ]),
      'template_ref': organization.setting([
        'appRepository.ref',
        'app_repository.ref',
        'shellTemplate.ref',
        'shell_template.ref',
        'template.ref',
      ], 'prod'),
      'terraform_project': organization.setting([
        'terraform.project',
        'terraformProject',
      ]),
    };
    for (final entry in defaults.entries) {
      if (!_edited.contains(entry.key)) _text[entry.key]!.text = entry.value;
    }
  }

  @override
  void dispose() {
    _tracking.close();
    for (final controller in _text.values) {
      controller.dispose();
    }
    super.dispose();
  }

  Future<void> _save() async {
    if (_saving || (_creating && _organization == null)) return;
    setState(() => _error = null);
    try {
      final changes = appEditorValues(
        input: _text.map((key, controller) => MapEntry(key, controller.text)),
        organization: _organization,
        existing: _existing,
        realm: _realm,
        status: _status,
        strategy: _strategy,
        cacheRefresh: _cacheRefresh,
        edited: _edited,
      );
      final deploy =
          _existing?.provisioned == true &&
          changes.keys.any(appRoutingFields.contains);
      if (deploy &&
          !await confirmSuncoastAction(
            context,
            title: 'Save and update app?',
            message: 'Changing hostnames or sign-in slugs updates the app’s preview and production deployments.',
            action: 'Save and update app',
          )) {
        return;
      }
      if (!mounted) return;
      setState(() => _saving = true);
      final result = await widget.platform.saveApp(
        id: widget.app?.id ?? _draftId,
        existing: _existing,
        changes: changes,
      );
      _savedApp = result;
      if (deploy) {
        await widget.platform.deploy(result, _tracking);
      }
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(deploy ? 'App saved and update queued.' : 'App saved.'),
        ),
      );
      Navigator.of(context).pop(result);
    } catch (error) {
      if (!mounted) return;
      setState(() {
        _error = switch (error) {
          AppEditorFailure(:final message) => message,
          OperationPending() => 'App saved. Open Deployment controls to check whether the update was queued.',
          _ when _savedApp != null =>
            'App saved. Open Deployment controls to check or retry the update.',
          _ => appActionError(
            error,
            'Could not save this app. Check your settings and try again.',
          ),
        };
      });
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  Widget _field(
    String key,
    String label, {
    String? hint,
    bool readOnly = false,
    int lines = 1,
  }) => Padding(
    padding: const EdgeInsets.only(bottom: 12),
    child: TextField(
      key: ValueKey(key),
      controller: _text[key],
      enabled: !_saving && _savedApp == null,
      readOnly: readOnly,
      maxLines: lines,
      autocorrect: false,
      decoration: InputDecoration(labelText: label, hintText: hint),
      onChanged: (_) => _edited.add(key),
    ),
  );

  Widget _select(
    String key,
    String label,
    String selected,
    Map<String, String> choices,
    ValueChanged<String> change, {
    bool readOnly = false,
  }) => Padding(
    padding: const EdgeInsets.only(bottom: 12),
    child: InputDecorator(
      decoration: InputDecoration(labelText: label),
      child: DropdownButtonHideUnderline(
        child: DropdownButton<String>(
          key: ValueKey(key),
          value: selected,
          isExpanded: true,
          items: [
            for (final entry in choices.entries)
              DropdownMenuItem(value: entry.key, child: Text(entry.value)),
          ],
          onChanged: _saving || _savedApp != null || readOnly
              ? null
              : (value) {
                  if (value == null) return;
                  setState(() {
                    _edited.add(key);
                    change(value);
                  });
                },
        ),
      ),
    ),
  );

  @override
  Widget build(BuildContext context) {
    final layout = SuncoastLayout.of(context);
    return PopScope(
      canPop: !_saving && _savedApp == null,
      child: Scaffold(
        appBar: AppBar(title: Text(_creating ? 'Create app' : 'Edit app')),
        body: SafeArea(
          child: FutureBuilder<void>(
            future: _load,
            builder: (context, snapshot) {
              if (snapshot.connectionState != ConnectionState.done) {
                return const Center(child: CircularProgressIndicator());
              }
              if (snapshot.hasError) {
                return Center(
                  child: TextButton.icon(
                    onPressed: () =>
                        setState(() => _load = _loadConfiguration()),
                    icon: const Icon(Icons.refresh),
                    label: const Text('Could not load app settings. Retry'),
                  ),
                );
              }
              if (_creating && _organization == null) {
                return const Center(
                  child: Text(
                    'An active organization is required to create an app.',
                  ),
                );
              }
              final domain = _existing?.domain ?? _organization!.domain;
              return Align(
                alignment: Alignment.topCenter,
                child: ConstrainedBox(
                  constraints: BoxConstraints(maxWidth: layout.contentWidth),
                  child: ListView(
                    padding: EdgeInsets.all(layout.pagePadding),
                    children: [
                      if (_creating)
                        _select(
                          'organization_id',
                          'Organization',
                          _organization!.id,
                          {for (final org in _organizations) org.id: org.name},
                          (id) => _selectOrganization(
                            _organizations.firstWhere((org) => org.id == id),
                          ),
                        ),
                      _field(
                        'app_key',
                        'App key',
                        hint: 'customer-portal',
                        readOnly: !_creating,
                      ),
                      _field('display_name', 'Display name'),
                      _select(
                        'keycloak_realm',
                        'Realm',
                        _realm,
                        appRealms,
                        (value) => _realm = value,
                        readOnly: !_creating,
                      ),
                      _select(
                        'status',
                        'App status',
                        _status,
                        appStatuses,
                        (value) => _status = value,
                      ),
                      Text('Domain $domain'),
                      const SizedBox(height: 12),
                      _field(
                        'production_hostname',
                        'Production subdomain',
                        hint: 'Defaults to the app key',
                      ),
                      _field(
                        'preview_hostname',
                        'Preview subdomain',
                        hint: 'Defaults to app key-preview',
                      ),
                      ExpansionTile(
                        initiallyExpanded:
                            _creating &&
                            _text['template_source_repo']!.text.trim().isEmpty,
                        tilePadding: EdgeInsets.zero,
                        title: const Text('Deployment settings'),
                        children: [
                          _field('template_source_repo', 'GitHub repository'),
                          _field('template_ref', 'Source ref', hint: 'prod'),
                          _field('template_commit_sha', 'Pinned commit'),
                          _select(
                            'deployment_strategy',
                            'Deployment strategy',
                            _strategy,
                            appStrategies,
                            (value) => _strategy = value,
                          ),
                          _field('terraform_project', 'Terraform project'),
                          _field(
                            'terraform_workspace_production',
                            'Production workspace',
                            readOnly: _existing?.provisioned == true,
                          ),
                          _field(
                            'terraform_workspace_preview',
                            'Preview workspace',
                            readOnly: _existing?.provisioned == true,
                          ),
                          _field(
                            'app_auth_slug_production',
                            'Production sign-in slug',
                          ),
                          _field(
                            'app_auth_slug_preview',
                            'Preview sign-in slug',
                          ),
                          SwitchListTile(
                            contentPadding: EdgeInsets.zero,
                            title: const Text('Cache refresh'),
                            value: _cacheRefresh,
                            onChanged: _saving || _savedApp != null
                                ? null
                                : (value) => setState(() {
                                    _edited.add('cache_refresh_enabled');
                                    _cacheRefresh = value;
                                  }),
                          ),
                          _field(
                            'config_json',
                            'App configuration (JSON)',
                            lines: 5,
                          ),
                        ],
                      ),
                      if (_saving)
                        const LinearProgressIndicator(
                          semanticsLabel: 'Saving app',
                        ),
                      if (_error case final error?) ...[
                        const SizedBox(height: 12),
                        Semantics(
                          liveRegion: true,
                          child: Text(
                            error,
                            style: TextStyle(
                              color: Theme.of(context).colorScheme.error,
                            ),
                          ),
                        ),
                      ],
                      const SizedBox(height: 16),
                      FilledButton(
                        onPressed: _saving
                            ? null
                            : _savedApp == null
                            ? _save
                            : () => Navigator.of(context).pop(_savedApp),
                        child: Text(
                          _savedApp != null
                              ? 'Done'
                              : _creating
                              ? 'Create app'
                              : 'Save changes',
                        ),
                      ),
                    ],
                  ),
                ),
              );
            },
          ),
        ),
      ),
    );
  }
}
