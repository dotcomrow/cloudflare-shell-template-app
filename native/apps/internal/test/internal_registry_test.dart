import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:suncoast_flutter_shell/suncoast_flutter_shell.dart';
import 'package:suncoast_internal/compiled_modules.dart';
import 'package:suncoast_internal/main.dart';
import 'package:suncoast_module_contract/suncoast_module_contract.dart';

class _RegistryShell implements ShellServices {
  final requests = <Map<String, dynamic>>[];
  final _receipts = <String, Map<String, dynamic>>{};
  bool accessDenied = false;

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
    final requestId = input['request_id'] as String;
    final modules = payload['collection'] == 'modules';
    if (input['operation'] == 'platform.registry.detail.read') {
      _receipts[requestId] = modules
          ? {
              'versions': [
                {
                  'module_version': 'older-release',
                  'channel': 'prod',
                  'published_at': '2026-12-20T14:00:00Z',
                },
              ],
              'total': 11,
              'has_more': payload['offset'] == 0,
            }
          : {
              'item': {
                'slug': 'example',
                'display_name': 'Example app',
                'enabled': true,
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
    expect(input['operation'], 'platform.registry.inventory.read');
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
  });

  testWidgets('MFEs opens release history and paginates independently', (
    tester,
  ) async {
    final shell = _RegistryShell();
    await _open(tester, shell, 'mfes');
    await tester.tap(find.text('signal.research'));
    await tester.pumpAndSettle();
    expect(find.text('older-release'), findsOneWidget);
    expect(find.textContaining('Production'), findsOneWidget);
    await tester.tap(find.text('More releases'));
    await tester.pumpAndSettle();
    expect(shell.requests.last, {
      'collection': 'modules',
      'key': 'signal.research',
      'offset': 10,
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
