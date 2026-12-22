import 'dart:async';

import 'package:material_ui/material_ui.dart';
import 'package:suncoast_module_contract/suncoast_module_contract.dart';
import 'package:suncoast_ui/suncoast_ui.dart';

import 'systems_service.dart';

class InternalSystems extends StatefulWidget {
  const InternalSystems({super.key, required this.services});

  final ModuleServices services;

  @override
  State<InternalSystems> createState() => _InternalSystemsState();
}

class _InternalSystemsState extends State<InternalSystems> {
  late final _systemsService = SystemsService(widget.services);
  final _reports = <String, SystemReport>{};
  final _unavailable = <String>{};
  List<MonitoredSystem>? _systems;
  bool _loading = false;
  bool _inventoryUnavailable = false;
  Timer? _refreshTimer;

  @override
  void initState() {
    super.initState();
    unawaited(_load(discover: true));
    _refreshTimer = Timer.periodic(const Duration(seconds: 30), (_) {
      if (ModalRoute.of(context)?.isCurrent == true) {
        unawaited(_load(discover: _systems == null));
      }
    });
  }

  @override
  void dispose() {
    _refreshTimer?.cancel();
    super.dispose();
  }

  Future<void> _load({required bool discover}) async {
    if (_loading) return;
    setState(() => _loading = true);
    try {
      var systems = _systems;
      if (discover || systems == null) {
        try {
          systems = await _systemsService.list();
          if (!mounted) return;
          setState(() {
            _systems = systems;
            _inventoryUnavailable = false;
          });
        } on GraphqlFailure {
          if (!mounted) return;
          setState(() => _inventoryUnavailable = true);
        }
      }
      if (systems == null) return;
      // Keep collector concurrency bounded as more hosts are registered.
      for (var offset = 0; offset < systems.length && mounted; offset += 3) {
        await Future.wait(systems.skip(offset).take(3).map(_loadSummary));
      }
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _loadSummary(MonitoredSystem system) async {
    try {
      final report = await _systemsService.report(
        system,
        'quick,storage',
        summary: true,
      );
      if (!mounted) return;
      setState(() {
        _reports[system.id] = report;
        _unavailable.remove(system.id);
      });
    } on GraphqlFailure {
      if (mounted) setState(() => _unavailable.add(system.id));
    }
  }

  @override
  Widget build(BuildContext context) => _MonitoringList(
    children: [
      Row(
        children: [
          Expanded(
            child: Text(
              'Monitored systems',
              style: Theme.of(context).textTheme.titleLarge,
            ),
          ),
          TextButton.icon(
            onPressed: _loading ? null : () => _load(discover: true),
            icon: const Icon(Icons.refresh),
            label: const Text('Refresh'),
          ),
        ],
      ),
      if (_loading) const LinearProgressIndicator(),
      if (_inventoryUnavailable)
        const _Message('Could not refresh the system inventory.'),
      if (_systems?.isEmpty == true)
        const _Message('No systems are configured.'),
      for (final system in _systems ?? const <MonitoredSystem>[])
        Card(
          child: ListTile(
            title: Text(system.name),
            subtitle: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                if (_unavailable.contains(system.id))
                  Text(
                    _reports.containsKey(system.id)
                        ? 'Showing previous readings'
                        : 'Readings unavailable',
                  ),
                if (_reports[system.id] case final report?) ...[
                  _HealthChip(report.status),
                  _Metrics(report),
                ],
              ],
            ),
            trailing: const Icon(Icons.chevron_right),
            onTap: () => Navigator.of(context).push<void>(
              MaterialPageRoute(
                builder: (_) =>
                    _SystemDetails(system: system, service: _systemsService),
              ),
            ),
          ),
        ),
    ],
  );
}

enum _Section {
  health('Health', 'quick,storage,sessions'),
  storage('Storage', 'storage'),
  services('Services', 'services'),
  ports('Ports', 'ports'),
  hardware('Hardware', 'hardware'),
  logs('Logs', 'logs');

  const _Section(this.label, this.sections);

  final String label;
  final String sections;
}

class _SystemDetails extends StatefulWidget {
  const _SystemDetails({required this.system, required this.service});

  final MonitoredSystem system;
  final SystemsService service;

  @override
  State<_SystemDetails> createState() => _SystemDetailsState();
}

class _SystemDetailsState extends State<_SystemDetails> {
  _Section _section = _Section.health;
  late final _reports = {_section: _get(_section)};

  Future<SystemReport> _get(_Section section) => widget.service.report(
    widget.system,
    section.sections,
    options: section == _Section.logs ? const {'range': 'all'} : const {},
  );

  void _openLogs(String target, {bool journal = false}) {
    unawaited(
      Navigator.of(context).push<void>(
        MaterialPageRoute(
          builder: (_) => _LogDetails(
            target: target,
            journal: journal,
            service: widget.service,
            system: widget.system,
          ),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(title: Text(widget.system.name)),
    body: SafeArea(
      child: _MonitoringList(
        children: [
          Wrap(
            spacing: 8,
            children: [
              for (final section in _Section.values)
                if (section == _Section.health ||
                    widget.system.sections.isEmpty ||
                    widget.system.sections.contains(section.sections))
                  ChoiceChip(
                    label: Text(section.label),
                    selected: _section == section,
                    onSelected: (selected) {
                      if (selected) {
                        setState(() {
                          _section = section;
                          _reports.putIfAbsent(section, () => _get(section));
                        });
                      }
                    },
                  ),
            ],
          ),
          Align(
            alignment: Alignment.centerRight,
            child: TextButton.icon(
              onPressed: () =>
                  setState(() => _reports[_section] = _get(_section)),
              icon: const Icon(Icons.refresh),
              label: const Text('Refresh section'),
            ),
          ),
          FutureBuilder<SystemReport>(
            key: ValueKey(_section),
            future: _reports[_section],
            builder: (context, state) {
              if (state.connectionState != ConnectionState.done) {
                return const LinearProgressIndicator();
              }
              final report = state.data;
              if (report == null) {
                return const _Message('Could not load this section.');
              }
              return Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  if (report.incomplete)
                    const _Message(
                      'One or more collectors did not return data.',
                    ),
                  ...switch (_section) {
                    _Section.health => [
                      Align(
                        alignment: Alignment.centerLeft,
                        child: _HealthChip(report.status),
                      ),
                      _Metrics(report),
                      _Reading(
                        'Database sessions',
                        report.metric('dbSessions', 'sessions'),
                      ),
                      _Reading(
                        'SSH sessions',
                        report.metric('sshSessions', 'sessions'),
                      ),
                      _Reading(
                        'Uptime (hours)',
                        report.metric('uptimeHours', 'system'),
                      ),
                      if (report.collectedAt case final time?)
                        _Message(
                          'Collected ${MaterialLocalizations.of(context).formatTimeOfDay(TimeOfDay.fromDateTime(time.toLocal()))}',
                        ),
                    ],
                    _Section.storage => _storageRows(report),
                    _Section.services => _services(
                      report,
                      (service) => _openLogs(service, journal: true),
                    ),
                    _Section.ports => _ports(report),
                    _Section.hardware => _hardware(report),
                    _Section.logs => _logFiles(
                      report,
                      (file) => _openLogs(file),
                    ),
                  },
                ],
              );
            },
          ),
        ],
      ),
    ),
  );
}

class _LogDetails extends StatefulWidget {
  const _LogDetails({
    required this.target,
    required this.journal,
    required this.service,
    required this.system,
  });

  final String target;
  final bool journal;
  final SystemsService service;
  final MonitoredSystem system;

  @override
  State<_LogDetails> createState() => _LogDetailsState();
}

class _LogDetailsState extends State<_LogDetails> {
  late Future<SystemReport> _report = _load();
  late bool _today = widget.journal;

  Future<SystemReport> _load() => widget.service.report(
    widget.system,
    'logs',
    options: {
      (widget.journal ? 'service' : 'file'): widget.target,
      'lines': widget.journal ? 200 : 300,
      'range': _today ? 'today' : 'all',
    },
  );

  void _setRange(bool today) {
    if (_today == today) return;
    setState(() {
      _today = today;
      _report = _load();
    });
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(title: Text(widget.journal ? 'Service logs' : 'Log file')),
    body: SafeArea(
      child: FutureBuilder<SystemReport>(
        future: _report,
        builder: (context, state) {
          final result = state.data;
          final source = record(
            result?.snapshot[widget.journal
                ? 'serviceLogs'
                : 'logFileContents'],
          );
          final lines =
              source?[widget.target] ??
              (widget.journal && source?.length == 1
                  ? source!.values.single
                  : null);
          return _MonitoringList(
            children: [
              Text(
                widget.target,
                style: Theme.of(context).textTheme.titleMedium,
              ),
              Wrap(
                spacing: 8,
                children: [
                  ChoiceChip(
                    label: const Text('Today'),
                    selected: _today,
                    onSelected: (_) => _setRange(true),
                  ),
                  ChoiceChip(
                    label: const Text('All dates'),
                    selected: !_today,
                    onSelected: (_) => _setRange(false),
                  ),
                  TextButton.icon(
                    onPressed: state.connectionState != ConnectionState.done
                        ? null
                        : () => setState(() => _report = _load()),
                    icon: const Icon(Icons.refresh),
                    label: const Text('Refresh log'),
                  ),
                ],
              ),
              if (state.connectionState != ConnectionState.done)
                const LinearProgressIndicator()
              else if (result == null || result.incomplete && lines is! List)
                const _Message('Could not load this log.')
              else if (lines is! List || lines.isEmpty)
                const _Message('No log lines were returned.')
              else
                SelectionArea(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      for (final line in lines)
                        Text(
                          line is String
                              ? line
                              : text(
                                  record(line)?['message'],
                                  text(record(line)?['line']),
                                ),
                        ),
                    ],
                  ),
                ),
            ],
          );
        },
      ),
    ),
  );
}

List<Widget> _storageRows(SystemReport report) => _rows(
  report.rows('storageInventory'),
  'No storage mounts were returned.',
  (row) => ListTile(
    title: Text(
      text(row['mountpoint'], text(row['target'], text(row['mount'], 'Mount'))),
    ),
    subtitle: Text(text(row['source'], text(row['filesystem']))),
    trailing: Text(
      _percentage(row['used_percent'] ?? row['use_percent'] ?? row['use_pct']),
    ),
  ),
);

List<Widget> _services(SystemReport report, void Function(String) open) =>
    _rows(report.rows('services'), 'No services were returned.', (row) {
      final id = text(row['id'], text(row['name']));
      return ListTile(
        title: Text(text(row['name'], id.isEmpty ? 'Service' : id)),
        subtitle: Text(text(row['description'])),
        trailing: _HealthChip(text(row['status'], 'unknown')),
        onTap: id.isEmpty ? null : () => open(id),
      );
    });

List<Widget> _ports(SystemReport report) => _rows(
  report.rows('listeningPorts'),
  'No listening ports were returned.',
  (row) => ListTile(
    title: Text(
      '${text(row['protocol']).toUpperCase()} ${row['port'] ?? ''}'.trim(),
    ),
    subtitle: Text(
      text(row['serviceId'], text(row['processName'], 'Process unavailable')),
    ),
  ),
);

List<Widget> _hardware(SystemReport report) {
  final hardware = record(report.snapshot['hardware']);
  if (hardware == null || hardware.isEmpty) {
    return const [_Message('No hardware inventory was returned.')];
  }
  return [
    for (final group in hardware.entries)
      if (group.value is Map || group.value is List)
        ExpansionTile(
          title: Text(_label(group.key)),
          children: [
            Padding(
              padding: const EdgeInsets.all(16),
              child: SelectableText(_hardwareLines(group.value).join('\n')),
            ),
          ],
        ),
  ];
}

Iterable<String> _hardwareLines(Object? value, [String label = '']) sync* {
  if (value is Map<String, dynamic>) {
    for (final item in value.entries) {
      yield* _hardwareLines(item.value, _label(item.key));
    }
  } else if (value is List) {
    for (final entry in value) {
      yield* _hardwareLines(entry, label);
    }
  } else if (value is String || value is num || value is bool) {
    yield label.isEmpty ? '$value' : '$label  $value';
  }
}

List<Widget> _logFiles(SystemReport report, void Function(String) open) =>
    _rows(report.rows('logFiles'), 'No log files were returned.', (row) {
      final file = text(row['path'], text(row['file']));
      return ListTile(
        title: Text(file.isEmpty ? 'Log file' : file),
        trailing: const Icon(Icons.chevron_right),
        onTap: file.isEmpty ? null : () => open(file),
      );
    });

List<Widget> _rows(
  List<Map<String, dynamic>> rows,
  String empty,
  Widget Function(Map<String, dynamic>) builder,
) => rows.isEmpty ? [_Message(empty)] : rows.map(builder).toList();

class _MonitoringList extends StatelessWidget {
  const _MonitoringList({required this.children});

  final List<Widget> children;

  @override
  Widget build(BuildContext context) {
    final layout = SuncoastLayout.of(context);
    return Center(
      child: ConstrainedBox(
        constraints: BoxConstraints(maxWidth: layout.contentWidth),
        child: ListView(
          padding: EdgeInsets.all(layout.pagePadding),
          children: children,
        ),
      ),
    );
  }
}

class _Metrics extends StatelessWidget {
  const _Metrics(this.report);

  final SystemReport report;

  @override
  Widget build(BuildContext context) => Wrap(
    spacing: 12,
    children: [
      Text('CPU ${_percentage(report.metric('cpuPercent', 'system'))}'),
      Text('Memory ${_percentage(report.metric('memoryPercent', 'system'))}'),
      Text(
        'Storage ${_percentage(report.metric('storageUsedPercent', 'storage'))}',
      ),
    ],
  );
}

class _Reading extends StatelessWidget {
  const _Reading(this.label, this.value);
  final String label;
  final num? value;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.symmetric(vertical: 4),
    child: Text('$label  ${value ?? '—'}'),
  );
}

class _HealthChip extends StatelessWidget {
  const _HealthChip(this.status);
  final String status;

  @override
  Widget build(BuildContext context) => SuncoastStatus(
    _label(status),
    tone: switch (status) {
      'healthy' || 'running' || 'active' => SuncoastStatusTone.success,
      'partial' || 'warning' || 'degraded' => SuncoastStatusTone.active,
      'failed' || 'critical' => SuncoastStatusTone.error,
      _ => SuncoastStatusTone.neutral,
    },
  );
}

class _Message extends StatelessWidget {
  const _Message(this.text);
  final String text;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.symmetric(vertical: 8),
    child: Text(text),
  );
}

String _label(String key) => key.isEmpty
    ? 'Unknown'
    : '${key[0].toUpperCase()}${key.substring(1).replaceAll('_', ' ')}';

String _percentage(Object? value) {
  final number = value is num
      ? value
      : num.tryParse(text(value).replaceFirst('%', ''));
  return number != null && number.isFinite ? '${number.round()}%' : '—';
}
