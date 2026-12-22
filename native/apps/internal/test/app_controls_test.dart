import 'package:material_ui/material_ui.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:suncoast_flutter_shell/suncoast_flutter_shell.dart';
import 'package:suncoast_internal/compiled_modules.dart';
import 'package:suncoast_internal/main.dart';
import 'package:suncoast_ui/suncoast_ui.dart';

const _appId = 'b55d42ba-cc9d-4e50-b1d3-d52285c0665d';

class _ControlShell implements ShellServices {
  final requestedModes = <String>[];
  final deploymentRequests = <String>[];
  final canceled = <String>[];
  final receipts = <String, Map<String, dynamic>>{};
  var currentDeployment = 'not_deployed';
  var deploymentStatus = 'succeeded';
  String? activeStoreMode;
  var storeRunStatus = 'queued';
  var receiptReads = 0;
  bool fallBackToReceiptRead = false;

  @override
  bool get supportsSignIn => true;

  @override
  Future<void> signIn() async {}

  @override
  Future<Map<String, dynamic>> execute(
    String document,
    Map<String, dynamic> variables, {
    String? operationName,
    Duration? operationTimeout,
  }) async {
    if (operationName == 'GetPlatformOperation') {
      receiptReads++;
      return _receipt(variables['operationId'] as String);
    }
    final input = variables['input'] as Map;
    if (operationName == 'SubmitPlatformOperation') {
      expect(document, contains('publish_async_request'));
      expect(input['handler'], 'platform-operation-worker');
      final id = input['request_id'] as String;
      expect(
        id,
        matches(
          RegExp(
            r'^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$',
          ),
        ),
      );
      final payload = input['payload'] as Map;
      expect(payload['app_id'], _appId);
      if (input['operation'] == 'platform.app.android-release') {
        expect(payload.keys.toSet(), {'app_id', 'mode'});
        final mode = payload['mode'] as String;
        requestedModes.add(mode);
        if (mode != 'list') activeStoreMode = mode;
        receipts[id] = {
          'runs': [
            if (activeStoreMode != null)
              {
                'id': 18,
                'mode': activeStoreMode,
                'status': storeRunStatus,
                if (storeRunStatus == 'completed') 'conclusion': 'success',
              },
            {
              'id': 17,
              'mode': 'sign',
              'status': 'completed',
              'conclusion': 'success',
            },
          ],
        };
      } else {
        expect(input['operation'], 'platform.app.deploy');
        expect(payload['app_key'], 'internal');
        expect(payload['realm'], 'internal');
        deploymentRequests.add(payload['operation_type'] as String);
        currentDeployment = 'queued';
        deploymentStatus = 'queued';
        receipts[id] = {'ok': true, 'operation_id': 'deployment-id'};
      }
      return {
        'publish_async_request': {'request_id': id, 'status': 'accepted'},
      };
    }
    expect(operationName, 'PlatformManagementAction');
    if (document.contains('gravitee_platform_deploy_api_canceloperation')) {
      canceled.add((input['path'] as Map)['id'] as String);
      currentDeployment = 'active';
      deploymentStatus = 'canceled';
      return {
        'platformManagementAction': {'ok': true, 'canceled': true},
      };
    }
    final query = input['query'] as Map;
    if (document.contains(
      'gravitee_directus_api_readitemsplatformappoperations',
    )) {
      expect(query['filter[app_id][_eq]'], _appId);
      return {
        'platformManagementAction': {
          'data': [
            {
              'id': 'deployment-id',
              'app_id': {'id': _appId},
              'operation_type': 'update',
              'status': deploymentStatus,
            },
          ],
        },
      };
    }
    expect(document, contains('gravitee_directus_api_readitemsplatformapps'));
    if (query.containsKey('filter[id][_eq]')) {
      expect(query['filter[id][_eq]'], _appId);
    }
    return {
      'platformManagementAction': {
        'data': [
          {
            'id': _appId,
            'app_key': 'internal',
            'display_name': 'Internal',
            'deployment_status': currentDeployment,
            'keycloak_realm': 'internal',
            'preview_hostname': 'internal-preview.suncoast.systems',
          },
        ],
      },
    };
  }

  @override
  Stream<Map<String, dynamic>> subscribe(
    String document,
    Map<String, dynamic> variables, {
    String? operationName,
  }) async* {
    expect(operationName, 'StreamPlatformOperation');
    expect(document, contains('subscription StreamPlatformOperation'));
    final id = variables['operationId'] as String;
    if (fallBackToReceiptRead) return;
    yield {
      'graphql_client_async_messages': [
        {'request_id': id, 'status': 'queued'},
      ],
    };
    yield _receipt(id);
  }

  Map<String, dynamic> _receipt(String id) => {
    'graphql_client_async_messages': [
      {
        'request_id': id,
        'status': 'succeeded',
        'response_payload': receipts[id],
      },
    ],
  };

  @override
  void signOut() {}
}

Future<void> _openDetails(
  WidgetTester tester,
  _ControlShell shell,
  double width,
) async {
  await tester.binding.setSurfaceSize(Size(width, 780));
  addTearDown(() => tester.binding.setSurfaceSize(null));
  await tester.pumpWidget(
    SuncoastApp(
      profile: internalProfile,
      registeredModules: internalModules,
      shell: shell,
      initiallySignedIn: true,
    ),
  );
  await tester.pumpAndSettle();
  await tester.tap(find.text('Internal'));
  await tester.pumpAndSettle();
}

void main() {
  for (final width in [320.0, 1100.0]) {
    testWidgets(
      'deployment controls use queued commands at ${width.toInt()} pixels',
      (tester) async {
        final shell = _ControlShell()..fallBackToReceiptRead = width > 1000;
        await _openDetails(tester, shell, width);
        await tester.tap(find.text('Deployment controls'));
        await tester.pumpAndSettle();
        await tester.tap(find.text('Deploy app'));
        await tester.pumpAndSettle();
        expect(shell.deploymentRequests, isEmpty);
        await tester.tap(find.widgetWithText(FilledButton, 'Deploy app').last);
        await tester.pumpAndSettle();
        expect(shell.deploymentRequests, ['create']);
        expect(shell.receiptReads, width > 1000 ? 1 : 0);
        expect(find.text('Deployment queued.'), findsOneWidget);
        expect(
          tester
              .widget<FilledButton>(
                find.widgetWithText(FilledButton, 'Update app'),
              )
              .onPressed,
          isNull,
        );
        await tester.tap(find.text('Cancel deployment'));
        await tester.pumpAndSettle();
        expect(shell.canceled, isEmpty);
        await tester.tap(
          find.widgetWithText(FilledButton, 'Cancel deployment'),
        );
        await tester.pumpAndSettle();
        expect(shell.canceled, ['deployment-id']);
        expect(find.text('Cancellation requested.'), findsOneWidget);
        expect(tester.takeException(), isNull);
      },
    );

    testWidgets(
      'store release controls require confirmation and render history at ${width.toInt()} pixels',
      (tester) async {
        final shell = _ControlShell();
        await _openDetails(tester, shell, width);
        await tester.tap(find.text('Android releases'));
        await tester.pumpAndSettle();
        expect(shell.requestedModes, ['list']);
        expect(find.text('Download bundle'), findsOneWidget);
        await tester.tap(find.text('Build unsigned bundle'));
        await tester.pumpAndSettle();
        expect(shell.requestedModes.last, 'build');
        expect(find.text('Unsigned bundle'), findsOneWidget);
        shell.activeStoreMode = null;
        await tester.tap(find.text('Refresh history'));
        await tester.pumpAndSettle();
        await tester.tap(find.text('Build signed bundle'));
        await tester.pumpAndSettle();
        expect(shell.requestedModes.last, 'sign');
        shell.activeStoreMode = null;
        await tester.tap(find.text('Refresh history'));
        await tester.pumpAndSettle();
        final commandsBeforeUpload = List.of(shell.requestedModes);

        await tester.tap(find.text('Submit to Internal testing'));
        await tester.pumpAndSettle();
        expect(shell.requestedModes, commandsBeforeUpload);
        await tester.tap(find.text('Back'));
        await tester.pumpAndSettle();
        expect(shell.requestedModes, commandsBeforeUpload);
        await tester.tap(find.text('Submit to Internal testing'));
        await tester.pumpAndSettle();
        await tester.tap(
          find.widgetWithText(FilledButton, 'Submit to Internal testing').last,
        );
        await tester.pumpAndSettle();
        expect(shell.requestedModes, [...commandsBeforeUpload, 'upload']);
        expect(find.text('Internal testing upload'), findsOneWidget);
        expect(find.text('Queued'), findsOneWidget);
        expect(
          tester
              .widget<OutlinedButton>(
                find.widgetWithText(OutlinedButton, 'Build signed bundle'),
              )
              .onPressed,
          isNull,
        );
        expect(tester.takeException(), isNull);
        await tester.pumpWidget(const SizedBox.shrink());
      },
    );
  }

  testWidgets('queued store builds refresh through bundle availability', (
    tester,
  ) async {
    final shell = _ControlShell();
    await _openDetails(tester, shell, 1100);
    await tester.tap(find.text('Android releases'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Build unsigned bundle'));
    await tester.pumpAndSettle();
    expect(find.text('Queued'), findsOneWidget);
    shell.storeRunStatus = 'in_progress';
    await tester.pump(const Duration(seconds: 30));
    await tester.pumpAndSettle();
    expect(shell.requestedModes, ['list', 'build', 'list']);
    expect(find.text('In progress'), findsOneWidget);
    shell.storeRunStatus = 'completed';
    await tester.pump(const Duration(seconds: 30));
    await tester.pumpAndSettle();
    expect(find.text('Unsigned bundle'), findsOneWidget);
    expect(find.text('Download bundle'), findsOneWidget);
    await tester.pump(const Duration(minutes: 1));
    expect(shell.requestedModes, ['list', 'build', 'list', 'list']);
  });

  test('designer colors and typography can replace Suncoast defaults', () {
    final colors = ColorScheme.fromSeed(seedColor: Colors.deepOrange);
    const typography = TextTheme(titleMedium: TextStyle(fontSize: 23));
    final theme = suncoastTheme(
      brightness: Brightness.light,
      colors: colors,
      typography: typography,
      cardRadius: 24,
      layout: const SuncoastLayout(pagePadding: 20, contentWidth: 900),
    );
    expect(theme.colorScheme, colors);
    expect(theme.textTheme.titleMedium?.fontSize, 23);
    expect(theme.extension<SuncoastLayout>()?.contentWidth, 900);
    expect(
      (theme.cardTheme.shape as RoundedRectangleBorder).borderRadius,
      BorderRadius.circular(24),
    );
  });
}
