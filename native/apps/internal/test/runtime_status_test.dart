import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:suncoast_flutter_shell/suncoast_flutter_shell.dart';
import 'package:suncoast_internal/compiled_modules.dart';
import 'package:suncoast_internal/main.dart';
import 'package:suncoast_module_contract/suncoast_module_contract.dart';

class _RuntimeShell implements ShellServices {
  final requests = <Map<String, dynamic>>[];
  final detailLookups = <String>[];
  int summaryReads = 0;
  bool summaryUnavailable = false;

  @override
  bool get supportsSignIn => true;

  @override
  Future<void> signIn() async {}

  @override
  void signOut() {}

  @override
  Future<Map<String, dynamic>> execute(
    String document,
    Map<String, dynamic> variables, {
    String? operationName,
    Duration? operationTimeout,
  }) async {
    final input = variables['input'] as Map<String, dynamic>;
    if (operationName == 'SubmitPlatformOperation') {
      expect(document, contains('publish_async_request'));
      requests.add(input);
      return {
        'publish_async_request': {'request_id': input['request_id']},
      };
    }
    expect(operationName, 'RuntimeStatusAction');
    expect(
      document,
      contains('gravitee_runtime_status_api_hasurafetchruntimestatus'),
    );
    if (input['action'] == 'summary') {
      summaryReads++;
      if (summaryUnavailable) {
        throw const GraphqlFailure(GraphqlError.connection);
      }
      return {
        'runtimeStatusAction': {
          // A critical canary is a valid summary.
          'ok': false,
          'generated_at': '2026-12-22T03:00:00Z',
          'items': [
            {
              'definition': {
                'key': 'preview-health',
                'name': 'Preview health',
                'enabled': true,
              },
              'latest_run': {
                'id': 'prior-run',
                'severity': 'critical',
                'summary': 'One check failed',
                'duration_ms': 525,
              },
            },
            {
              'definition': {
                'key': 'paused',
                'name': 'Paused check',
                'enabled': false,
              },
            },
          ],
        },
      };
    }
    expect(input['action'], 'run_detail');
    detailLookups.add(input['run_id'] as String);
    return {'runtimeStatusAction': _result('prior-run', 'Last result')};
  }

  @override
  Stream<Map<String, dynamic>> subscribe(
    String document,
    Map<String, dynamic> variables, {
    String? operationName,
  }) async* {
    expect(operationName, 'StreamPlatformOperation');
    expect(document, contains('graphql_client_async_messages'));
    expect(variables['operationId'], requests.single['request_id']);
    yield {
      'graphql_client_async_messages': [
        {
          'request_id': variables['operationId'],
          'status': 'succeeded',
          'response_payload': _result('new-run', 'New result'),
        },
      ],
    };
  }
}

Map<String, dynamic> _result(String id, String summary) => {
  'run': {
    'id': id,
    'status': 'succeeded',
    'severity': 'healthy',
    'summary': summary,
    'request_id': 'canary-request',
    'duration_ms': 730,
  },
  'steps': [
    {'name': 'Service check', 'status': 'succeeded', 'severity': 'healthy'},
  ],
};

Future<void> _open(WidgetTester tester, _RuntimeShell shell) async {
  await tester.binding.setSurfaceSize(const Size(320, 820));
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
          {'id': 'internal.runtime', 'label': 'Runtime'},
        ],
      },
    ),
  );
  await tester.pumpAndSettle();
}

Future<void> _tap(WidgetTester tester, Finder finder) async {
  await tester.ensureVisible(finder);
  await tester.tap(finder);
  await tester.pumpAndSettle();
}

void main() {
  testWidgets('shows live canary status and opens the latest run on a phone', (
    tester,
  ) async {
    final shell = _RuntimeShell();
    await _open(tester, shell);
    expect(find.text('1 critical'), findsOneWidget);
    expect(find.text('Paused check'), findsOneWidget);
    expect(
      find.widgetWithText(FilledButton, 'Run').last.evaluate().single.widget,
      isA<FilledButton>().having(
        (button) => button.onPressed,
        'onPressed',
        isNull,
      ),
    );
    await _tap(tester, find.widgetWithText(TextButton, 'Details').first);
    expect(shell.detailLookups, ['prior-run']);
    expect(find.text('Last result'), findsOneWidget);
    expect(find.text('Service check'), findsOneWidget);
  });

  testWidgets(
    'runs a canary via the shared Kafka receipt and refreshes status',
    (tester) async {
      final shell = _RuntimeShell();
      await _open(tester, shell);
      await _tap(tester, find.widgetWithText(FilledButton, 'Run').first);
      expect(shell.requests, isEmpty);
      await _tap(tester, find.widgetWithText(FilledButton, 'Run check'));
      final request = shell.requests.single;
      expect(request['handler'], 'platform-operation-worker');
      expect(request['operation'], 'platform.runtime-canary.run');
      expect(request['payload'], {
        'definition_key': 'preview-health',
        'source': 'manual',
      });
      expect(request['metadata']['module_key'], 'internal.runtime');
      expect(
        request['metadata']['resource']['kind'],
        'platform.runtime-canary',
      );
      expect(shell.summaryReads, 2);
      expect(find.text('New result'), findsOneWidget);
    },
  );

  testWidgets('preserves the previous summary when a refresh fails', (
    tester,
  ) async {
    final shell = _RuntimeShell();
    await _open(tester, shell);
    shell.summaryUnavailable = true;
    await _tap(tester, find.text('Refresh'));
    expect(
      find.text('Connection interrupted. Refresh to check the latest status.'),
      findsOneWidget,
    );
    expect(find.text('Preview health'), findsOneWidget);
  });
}
