import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:suncoast_flutter_shell/suncoast_flutter_shell.dart';
import 'package:suncoast_internal/compiled_modules.dart';
import 'package:suncoast_internal/main.dart';
import 'package:suncoast_module_contract/suncoast_module_contract.dart';

class _MonitoringShell implements ShellServices {
  final statsInputs = <Map<String, dynamic>>[];
  bool runtimeUnavailable = false;
  bool storageUnavailable = false;

  @override
  bool get supportsSignIn => true;

  @override
  Future<void> signIn() async {}

  @override
  void signOut() {}

  @override
  Stream<Map<String, dynamic>> subscribe(
    String document,
    Map<String, dynamic> variables, {
    String? operationName,
  }) => throw StateError('Monitoring reads through the shell GraphQL service.');

  @override
  Future<Map<String, dynamic>> execute(
    String document,
    Map<String, dynamic> variables, {
    String? operationName,
    Duration? operationTimeout,
  }) async {
    final input = variables['input'] as Map<String, dynamic>;
    switch (operationName) {
      case 'PlatformManagementAction':
        return {
          'platformManagementAction': {
            'data': [
              {
                'app_key': 'internal',
                'display_name': 'Internal',
                'deployment_status': 'deployed',
                'last_deployed_at': '2026-12-22T03:00:00Z',
              },
            ],
          },
        };
      case 'RuntimeStatusAction':
        if (runtimeUnavailable) {
          throw const GraphqlFailure(GraphqlError.connection);
        }
        return {
          'runtimeStatusAction': {'items': []},
        };
      case 'VmStatsAction':
        expect(document, contains('gravitee_vm_stats_api_hasurafetchstats'));
        statsInputs.add(input);
        if (input['action'] == 'systems') {
          return {
            'vmStatsAction': {
              'systems': [
                {
                  'id': 'preview-host',
                  'name': 'Preview host',
                  'sections': [
                    {'id': 'quick'},
                    {'id': 'storage'},
                    {'id': 'logs'},
                    {'id': 'services'},
                  ],
                },
              ],
            },
          };
        }
        expect(input['system_id'], 'preview-host');
        return {
          'vmStatsAction': {
            'snapshot': {
              'systemId': 'preview-host',
              'status': 'healthy',
              'cpuPercent': 24,
              'memoryPercent': 51,
              'storageUsedPercent': storageUnavailable ? 0 : 42,
              if (input['sections'] == 'storage')
                'storageInventory': [
                  {'mountpoint': '/workspace', 'used_percent': 42},
                ],
              if (input['sections'] == 'services')
                'services': [
                  {
                    'id': 'example.service',
                    'name': 'Example service',
                    'status': 'running',
                  },
                ],
              if (input['sections'] == 'logs' && input['range'] == 'all')
                'logFiles': [
                  {'path': '/var/log/example.log'},
                ],
              if (input['file'] == '/var/log/example.log')
                'logFileContents': {
                  '/var/log/example.log': [
                    {'message': 'Test log entry'},
                  ],
                },
              if (input['service'] == 'example.service')
                'serviceLogs': {
                  'example.service': [
                    {'message': 'Test journal entry'},
                  ],
                },
            },
            if (storageUnavailable)
              'results': [
                {'id': 'system', 'status': 'ok'},
                {'id': 'storage', 'status': 'error'},
              ],
          },
        };
      default:
        throw StateError('Unexpected operation $operationName');
    }
  }
}

Future<void> _open(
  WidgetTester tester,
  _MonitoringShell shell,
  String id,
) async {
  await tester.binding.setSurfaceSize(const Size(320, 800));
  addTearDown(() => tester.binding.setSurfaceSize(null));
  await tester.pumpWidget(
    SuncoastApp(
      profile: internalProfile,
      registeredModules: internalModules,
      shell: shell,
      initiallySignedIn: true,
      configuration: {
        'version': 1,
        'modules': [
          {'id': 'internal.$id', 'label': id},
        ],
      },
    ),
  );
  await tester.pumpAndSettle();
}

Future<void> _tap(WidgetTester tester, String label) async {
  final finder = find.text(label);
  await tester.ensureVisible(finder);
  await tester.tap(finder);
  await tester.pumpAndSettle();
}

void main() {
  testWidgets('Overview reads live totals independently at phone width', (
    tester,
  ) async {
    final shell = _MonitoringShell()..runtimeUnavailable = true;
    await _open(tester, shell, 'overview');
    expect(find.text('1 managed'), findsOneWidget);
    expect(find.text('1 deployed'), findsOneWidget);
    expect(find.text('1 monitored'), findsOneWidget);
    expect(find.text('Unavailable'), findsOneWidget);
    expect(find.text('Internal'), findsOneWidget);
  });

  testWidgets(
    'Systems reads inventory, storage, and a bounded file log on demand',
    (tester) async {
      final shell = _MonitoringShell();
      await _open(tester, shell, 'systems');
      expect(shell.statsInputs.last, {
        'system_id': 'preview-host',
        'sections': 'quick,storage',
        'detail': 'summary',
        'limit': 1,
      });
      expect(find.text('CPU 24%'), findsOneWidget);
      await _tap(tester, 'Preview host');
      await _tap(tester, 'Storage');
      expect(shell.statsInputs.last['sections'], 'storage');
      expect(find.text('/workspace'), findsOneWidget);
      await _tap(tester, 'Logs');
      expect(shell.statsInputs.last, {
        'system_id': 'preview-host',
        'sections': 'logs',
        'range': 'all',
      });
      await _tap(tester, '/var/log/example.log');
      expect(shell.statsInputs.last, {
        'system_id': 'preview-host',
        'sections': 'logs',
        'file': '/var/log/example.log',
        'range': 'all',
        'lines': 300,
      });
      expect(find.text('Test log entry'), findsOneWidget);
      await _tap(tester, 'Today');
      expect(shell.statsInputs.last['range'], 'today');
      await _tap(tester, 'All dates');
      expect(shell.statsInputs.last['range'], 'all');
      await tester.pageBack();
      await tester.pumpAndSettle();
      await _tap(tester, 'Services');
      await _tap(tester, 'Example service');
      expect(shell.statsInputs.last, {
        'system_id': 'preview-host',
        'sections': 'logs',
        'service': 'example.service',
        'range': 'today',
        'lines': 200,
      });
      expect(find.text('Test journal entry'), findsOneWidget);
      await tester.pumpWidget(const SizedBox.shrink());
    },
  );

  testWidgets('Systems marks failed collector data missing instead of zero', (
    tester,
  ) async {
    final shell = _MonitoringShell()..storageUnavailable = true;
    await _open(tester, shell, 'systems');
    expect(find.text('Storage —'), findsOneWidget);
    expect(find.text('Storage 0%'), findsNothing);
    expect(find.text('Partial'), findsOneWidget);
    await tester.pumpWidget(const SizedBox.shrink());
  });
}
