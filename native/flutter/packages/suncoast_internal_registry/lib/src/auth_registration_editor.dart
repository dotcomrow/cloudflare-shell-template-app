part of '../suncoast_internal_registry.dart';

class _AuthRegistrationEditor extends StatefulWidget {
  const _AuthRegistrationEditor({required this.registration});

  final Map<String, dynamic> registration;

  @override
  State<_AuthRegistrationEditor> createState() =>
      _AuthRegistrationEditorState();
}

class _AuthRegistrationEditorState extends State<_AuthRegistrationEditor> {
  final _form = GlobalKey<FormState>();
  late final _display = TextEditingController(
    text: widget.registration['display_name'] as String?,
  );
  late final _primary = TextEditingController(
    text: widget.registration['base_url'] as String?,
  );
  late final _additional = TextEditingController(text: _additionalUrls());
  late bool _enabled = widget.registration['enabled'] == true;

  String _additionalUrls() {
    final value = widget.registration['base_urls'];
    if (value is! List) return '';
    return value
        .whereType<String>()
        .where((url) => url != _primary.text)
        .join('\n');
  }

  Iterable<String> _urls(String input) => input
      .split('\n')
      .map((line) => line.trim())
      .where((line) => line.isNotEmpty);

  bool _isHttpsUrl(String raw) {
    final url = Uri.tryParse(raw);
    return url != null &&
        url.scheme == 'https' &&
        url.host.isNotEmpty &&
        url.userInfo.isEmpty &&
        !raw.contains(RegExp(r'\s'));
  }

  void _save() {
    if (!_form.currentState!.validate()) return;
    final primary = _primary.text.trim();
    Navigator.of(context).pop({
      'slug': widget.registration['slug'],
      'expected_updated_at': widget.registration['updated_at'],
      'display_name': _display.text.trim(),
      'base_url': primary,
      'base_urls': {primary, ..._urls(_additional.text)}.toList(),
      'enabled': _enabled,
      if (widget.registration['module_key'] case final String module)
        'module_key': module,
    });
  }

  @override
  void dispose() {
    _display.dispose();
    _primary.dispose();
    _additional.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => AlertDialog(
    title: const Text('Edit Auth registration'),
    content: Form(
      key: _form,
      child: SingleChildScrollView(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            TextFormField(
              controller: _display,
              decoration: const InputDecoration(labelText: 'Display name'),
              validator: (value) =>
                  (value ?? '').trim().isEmpty ? 'Enter a display name.' : null,
            ),
            TextFormField(
              controller: _primary,
              decoration: const InputDecoration(labelText: 'Primary URL'),
              keyboardType: TextInputType.url,
              validator: (value) => _isHttpsUrl((value ?? '').trim())
                  ? null
                  : 'Enter an HTTPS URL.',
            ),
            TextFormField(
              controller: _additional,
              decoration: const InputDecoration(
                labelText: 'Additional URLs',
                helperText: 'One HTTPS URL per line',
              ),
              minLines: 2,
              maxLines: 4,
              validator: (value) => _urls(value ?? '').every(_isHttpsUrl)
                  ? null
                  : 'Enter HTTPS URLs only.',
            ),
            SwitchListTile(
              contentPadding: EdgeInsets.zero,
              title: const Text('Enabled'),
              value: _enabled,
              onChanged: (value) => setState(() => _enabled = value),
            ),
          ],
        ),
      ),
    ),
    actions: [
      TextButton(
        onPressed: () => Navigator.of(context).pop(),
        child: const Text('Cancel'),
      ),
      FilledButton(onPressed: _save, child: const Text('Save')),
    ],
  );
}
