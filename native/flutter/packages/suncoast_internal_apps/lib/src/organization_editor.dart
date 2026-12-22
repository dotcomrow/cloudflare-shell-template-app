import 'dart:convert';

import 'package:material_ui/material_ui.dart';

import 'app_configuration.dart';

import 'package:suncoast_module_contract/suncoast_module_contract.dart';

import 'platform.dart';
import 'presentation.dart';

class OrganizationEditor extends StatefulWidget {
  const OrganizationEditor({
    super.key,
    required this.platform,
    this.organization,
  });

  final InternalPlatform platform;
  final AppOrganization? organization;

  @override
  State<OrganizationEditor> createState() => _OrganizationEditorState();
}

class _OrganizationEditorState extends State<OrganizationEditor> {
  static const _fields = {
    'organization_key': 'Organization key',
    'name': 'Name',
    'default_domain': 'Default domain',
    'description': 'Description',
    'settings_json': 'Settings JSON',
  };

  late final _recordId = widget.organization?.id ?? newPlatformId();
  late final _fieldsByKey = {
    for (final field in _fields.keys) field: TextEditingController(),
  };
  late Future<AppOrganization?> _organization = _load();
  final _initialText = <String, String>{};
  String _status = 'active';
  bool _saving = false;
  String? _error;

  Future<AppOrganization?> _load() async {
    final id = widget.organization?.id;
    if (id == null) {
      _fieldsByKey['settings_json']!.text = '{}';
      return null;
    }
    final organization = await widget.platform.findOrganization(id);
    if (organization == null) throw StateError('Organization is unavailable');
    if (!mounted) return organization;
    for (final entry in _fieldsByKey.entries) {
      final value = organization.row[entry.key];
      entry.value.text = entry.key == 'settings_json'
          ? const JsonEncoder.withIndent('  ').convert(value ?? {})
          : value as String? ?? '';
      _initialText[entry.key] = entry.value.text;
    }
    final status = organization.row['status'];
    if (organizationStatuses.containsKey(status)) _status = status as String;
    return organization;
  }

  Future<void> _save(AppOrganization? existing) async {
    if (_saving) return;
    setState(() {
      _error = null;
      _saving = true;
    });
    try {
      final changes = organizationEditorValues(
        input: _fieldsByKey.map(
          (key, controller) => MapEntry(key, controller.text),
        ),
        status: _status,
        existing: existing,
      );
      if (existing != null) {
        changes.removeWhere(
          (field, _) =>
              _initialText.containsKey(field) &&
              _initialText[field] == _fieldsByKey[field]!.text,
        );
      }
      if (changes.isNotEmpty) {
        await widget.platform.saveOrganization(
          id: _recordId,
          existing: existing,
          changes: changes,
        );
      }
      if (mounted) Navigator.of(context).pop(true);
    } on AppEditorFailure catch (error) {
      if (mounted) setState(() => _error = error.message);
    } catch (error) {
      if (mounted) {
        setState(
          () => _error = appActionError(error, 'Could not save organization.'),
        );
      }
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  void dispose() {
    for (final controller in _fieldsByKey.values) {
      controller.dispose();
    }
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final creating = widget.organization == null;
    final title = creating ? 'Create organization' : 'Edit organization';
    return Scaffold(
      appBar: AppBar(title: Text(title)),
      body: SafeArea(
        child: FutureBuilder<AppOrganization?>(
          future: _organization,
          builder: (context, snapshot) {
            if (snapshot.connectionState != ConnectionState.done) {
              return const Center(child: CircularProgressIndicator());
            }
            if (snapshot.hasError) {
              return Center(
                child: TextButton.icon(
                  onPressed: () => setState(() => _organization = _load()),
                  icon: const Icon(Icons.refresh),
                  label: const Text('Could not load organization. Retry'),
                ),
              );
            }
            return Center(
              child: ConstrainedBox(
                constraints: const BoxConstraints(maxWidth: 700),
                child: ListView(
                  padding: const EdgeInsets.all(16),
                  children: [
                    for (final field in _fields.entries)
                      Padding(
                        padding: const EdgeInsets.only(bottom: 12),
                        child: TextField(
                          key: ValueKey(field.key),
                          controller: _fieldsByKey[field.key],
                          decoration: InputDecoration(labelText: field.value),
                          enabled: !_saving,
                          minLines: field.key == 'settings_json' ? 5 : 1,
                          maxLines: switch (field.key) {
                            'settings_json' => 10,
                            'description' => 3,
                            _ => 1,
                          },
                          autocorrect:
                              field.key == 'name' || field.key == 'description',
                        ),
                      ),
                    DropdownButtonFormField<String>(
                      initialValue: _status,
                      decoration: const InputDecoration(labelText: 'Status'),
                      items: [
                        for (final status in organizationStatuses.entries)
                          DropdownMenuItem(
                            value: status.key,
                            child: Text(status.value),
                          ),
                      ],
                      onChanged: _saving
                          ? null
                          : (status) => _status = status ?? _status,
                    ),
                    const SizedBox(height: 16),
                    if (_error case final error?)
                      Padding(
                        padding: const EdgeInsets.only(bottom: 12),
                        child: Text(
                          error,
                          style: TextStyle(
                            color: Theme.of(context).colorScheme.error,
                          ),
                        ),
                      ),
                    if (_saving) const LinearProgressIndicator(),
                    FilledButton(
                      onPressed: _saving ? null : () => _save(snapshot.data),
                      child: Text(creating ? title : 'Save changes'),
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
}
