import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:suncoast_flutter_shell/suncoast_flutter_shell.dart';
import 'package:suncoast_internal/compiled_modules.dart';
import 'package:suncoast_internal/main.dart';
import 'package:suncoast_module_contract/suncoast_module_contract.dart';

class _RegistryShell implements ShellServices {
  final requests = <Map<String, dynamic>>[];
  final operations = <String>[];
  final _receipts = <String, Map<String, dynamic>>{};
  bool accessDenied = false;
  bool writeAllowed = false;
  final writes = <Map<String, dynamic>>[];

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
    expect(operationName, 'SubmitPlatformOperation');
    expect(document, contains('publish_async_request'));
    final input = variables['input'] as Map<String, dynamic>;
    expect(input['handler'], 'platform-operation-worker');
    if (accessDenied) throw const GraphqlFailure(GraphqlError.denied);
    final payload = input['payload'] as Map<String, dynamic>;
    requests.add(payload);
    final operation = input['operation'] as String;
    operations.add(operation);
    final requestId = input['request_id'] as String;
    final modules = payload['collection'] == 'modules';
    if (input['operation'] == 'platform.registry.auth-app.update' ||
        input['operation'] == 'platform.registry.mfe.promote') {
      expect(writeAllowed, isTrue);
      writes.add(payload);
      _receipts[requestId] = {'ok': true};
      return {
        'publish_async_request': {'request_id': requestId},
      };
    }
    if (operation == 'platform.registry.detail.read' ||
        operation == 'platform.registry.preview.detail.read') {
      _receipts[requestId] = modules
          ? {
              if (writeAllowed) 'allowed_actions': ['mfe.promote'],
              'versions': [
                {
                  'module_version': 'older-release',
                  'channel': 'prod',
                  'published_at': '2026-12-20T14:00:00Z',
                },
                if (writeAllowed)
                  {
                    'module_version': 'preview-only-release',
                    'channel': 'preview',
                  },
              ],
              'total': 11,
              'has_more': payload['offset'] == 0,
            }
          : {
              if (writeAllowed) 'allowed_actions': ['auth-app.update'],
              'item': {
                'slug': 'example',
                'display_name': 'Example app',
                'enabled': true,
                'updated_at': '2026-12-20T09:11:00.001Z',
                'base_url': 'https://example.test',
                'base_urls': [
                  'https://example.test',
                  'https://preview.example.test',
                ],
              },
            };
      return {
        'publish_async_request': {'request_id': requestId},
      };
    }
    expect(
      operation,
      isIn([
        'platform.registry.inventory.read',
        'platform.registry.preview.inventory.read',
      ]),
    );
    _receipts[requestId] = {
      'items': [
        if (modules)
          {
            'module_key': 'signal.research',
            'latest_version_preview': '1.2.3',
            'latest_version_prod': '1.2.0',
          }
        else if (payload['filter'] != 'disabled')
          {'slug': 'example', 'display_name': 'Example app', 'enabled': true},
      ],
      'total': modules ? 21 : (payload['filter'] == 'disabled' ? 0 : 1),
      'has_more': modules && payload['offset'] == 0,
    };
    return {
      'publish_async_request': {'request_id': requestId},
    };
  }

  @override
  Stream<Map<String, dynamic>> subscribe(
    String document,
    Map<String, dynamic> variables, {
    String? operationName,
  }) async* {
    expect(operationName, 'StreamPlatformOperation');
    final id = variables['operationId'] as String;
    yield {
      'graphql_client_async_messages': [
        {
          'request_id': id,
          'status': 'succeeded',
          'response_payload': _receipts[id],
        },
      ],
    };
  }
}

Future<void> _open(WidgetTester tester, _RegistryShell shell, String id) async {
  await tester.binding.setSurfaceSize(const Size(320, 800));
  addTearDown(() => tester.binding.setSurfaceSize(null));
  await tester.pumpWidget(
    SuncoastApp(
      shell: shell,
      initiallySignedIn: true,
      profile: internalProfile,
      registeredModules: internalModules,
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

void main() {
  testWidgets('MFEs shows both channels and sends search and page requests', (
    tester,
  ) async {
    final shell = _RegistryShell();
    await _open(tester, shell, 'mfes');
    expect(find.text('signal.research'), findsOneWidget);
    expect(find.text('Preview 1.2.3'), findsOneWidget);
    expect(find.text('Production 1.2.0'), findsOneWidget);
    await tester.enterText(find.byType(TextField), 'signal');
    await tester.tap(find.byTooltip('Search'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Preview'));
    await tester.pumpAndSettle();
    expect(shell.requests.last, {
      'collection': 'modules',
      'filter': 'preview',
      'query': 'signal',
      'limit': 20,
      'offset': 0,
    });
    await tester.tap(find.text('Next'));
    await tester.pumpAndSettle();
    expect(shell.requests.last['offset'], 20);
  });

  testWidgets('Auth shows registry apps and filters enabled state', (
    tester,
  ) async {
    final shell = _RegistryShell();
    await _open(tester, shell, 'auth');
    expect(find.text('Example app'), findsOneWidget);
    await tester.tap(find.text('Disabled'));
    await tester.pumpAndSettle();
    expect(shell.requests.last['collection'], 'auth-apps');
    expect(shell.requests.last['filter'], 'disabled');
    expect(find.text('No Auth apps found.'), findsOneWidget);
  });

  testWidgets('Auth opens the saved registration and its URLs', (tester) async {
    final shell = _RegistryShell();
    await _open(tester, shell, 'auth');
    await tester.tap(find.text('Example app'));
    await tester.pumpAndSettle();
    expect(shell.requests.last, {'collection': 'auth-apps', 'key': 'example'});
    expect(find.text('https://example.test'), findsOneWidget);
    expect(find.text('https://preview.example.test'), findsOneWidget);
    expect(find.text('Edit registration'), findsNothing);
  });

  testWidgets('MFEs opens release history and paginates independently', (
    tester,
  ) async {
    final shell = _RegistryShell();
    await _open(tester, shell, 'mfes');
    await tester.tap(find.text('signal.research'));
    await tester.pumpAndSettle();
    expect(find.text('older-release'), findsOneWidget);
    expect(find.byTooltip('Promote older-release'), findsNothing);
    expect(find.textContaining('Production'), findsOneWidget);
    await tester.tap(find.text('More releases'));
    await tester.pumpAndSettle();
    expect(shell.requests.last, {
      'collection': 'modules',
      'key': 'signal.research',
      'offset': 10,
    });
  });

  testWidgets('Auth verifies URLs and sends the saved version on edit', (
    tester,
  ) async {
    final shell = _RegistryShell()..writeAllowed = true;
    await _open(tester, shell, 'auth');
    await tester.tap(find.text('Example app'));
    await tester.pumpAndSettle();
    expect(find.text('Edit registration'), findsNothing);
    await tester.tap(find.byTooltip('Back'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Preview registry'));
    await tester.pumpAndSettle();
    expect(shell.operations.last, 'platform.registry.preview.inventory.read');
    await tester.tap(find.text('Example app'));
    await tester.pumpAndSettle();
    expect(shell.operations.last, 'platform.registry.preview.detail.read');
    await tester.tap(find.text('Edit registration'));
    await tester.pumpAndSettle();
    final fields = find.byType(TextFormField);
    await tester.enterText(fields.at(0), 'Edited app');
    await tester.enterText(fields.at(1), 'http://example.test');
    await tester.tap(find.text('Save'));
    await tester.pumpAndSettle();
    expect(find.text('Enter an HTTPS URL.'), findsOneWidget);
    expect(shell.writes, isEmpty);
    await tester.enterText(fields.at(1), 'https://edited.example.test');
    await tester.tap(find.text('Save'));
    await tester.pumpAndSettle();
    expect(shell.writes.single, {
      'slug': 'example',
      'expected_updated_at': '2026-12-20T09:11:00.001Z',
      'display_name': 'Edited app',
      'base_url': 'https://edited.example.test',
      'base_urls': [
        'https://edited.example.test',
        'https://preview.example.test',
      ],
      'enabled': true,
    });
  });

  testWidgets('Release promotion requires the exact destination confirmation', (
    tester,
  ) async {
    final shell = _RegistryShell()..writeAllowed = true;
    await _open(tester, shell, 'mfes');
    await tester.tap(find.text('Preview registry'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('signal.research'));
    await tester.pumpAndSettle();
    expect(find.byTooltip('Promote preview-only-release'), findsNothing);
    await tester.tap(find.byTooltip('Promote older-release'));
    await tester.pumpAndSettle();
    expect(find.text('Promote to Preview?'), findsOneWidget);
    expect(shell.writes, isEmpty);
    await tester.tap(find.text('Promote'));
    await tester.pumpAndSettle();
    expect(shell.writes.single, {
      'module_key': 'signal.research',
      'module_version': 'older-release',
      'source_channel': 'prod',
      'target_channel': 'preview',
    });
  });

  testWidgets('Registry access denial is distinct from an empty inventory', (
    tester,
  ) async {
    await _open(tester, _RegistryShell()..accessDenied = true, 'auth');
    expect(
      find.text('You do not have access to the registry.'),
      findsOneWidget,
    );
    expect(find.text('No Auth apps found.'), findsNothing);
  });
}
