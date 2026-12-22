import 'dart:ui';

import 'package:flutter_test/flutter_test.dart';
import 'package:suncoast_flutter_shell/suncoast_flutter_shell.dart';
import 'package:suncoast_internal/compiled_modules.dart';
import 'package:suncoast_internal/main.dart';

class _Shell implements ShellServices {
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
    final query = (variables['input'] as Map)['query'] as Map;
    expect(operationName, 'PlatformManagementAction');
    expect(operationTimeout, const Duration(minutes: 2));
    if (document.contains(
      'gravitee_directus_api_readitemsplatformappoperations',
    )) {
      expect(query['filter[app_id][_eq]'], 'signal-id');
      return {
        'platformManagementAction': {
          'body': {
            'data': [
              {
                'app_id': {'id': 'signal-id'},
                'operation_type': 'update',
                'status': 'succeeded',
              },
              {
                'app_id': {'id': 'different-id'},
                'operation_type': 'delete',
                'status': 'failed',
              },
            ],
          },
        },
      };
    }
    expect(document, contains('gravitee_directus_api_readitemsplatformapps'));
    return {
      'platformManagementAction': {
        'body':
            '{"data":[{"id":"signal-id","app_key":"research","display_name":"Signal",'
            '"deployment_status":"active","deployed_source_version":"v42"}]}',
      },
    };
  }

  @override
  Stream<Map<String, dynamic>> subscribe(
    String document,
    Map<String, dynamic> variables, {
    String? operationName,
  }) => const Stream.empty();

  @override
  void signOut() {}
}

void main() {
  for (final width in [320.0, 1100.0]) {
    testWidgets('Apps is usable at ${width.toInt()} logical pixels', (
      tester,
    ) async {
      await tester.binding.setSurfaceSize(Size(width, 640));
      addTearDown(() => tester.binding.setSurfaceSize(null));
      await tester.pumpWidget(
        SuncoastApp(
          profile: internalProfile,
          registeredModules: internalModules,
          shell: _Shell(),
          configuration: {
            'version': 1,
            'modules': [
              {'id': 'internal.apps', 'label': 'Applications'},
              {'id': 'unbundled.feature', 'label': 'Unknown'},
            ],
          },
        ),
      );
      await tester.tap(find.text('Continue with Google'));
      await tester.pumpAndSettle();
      expect(find.text('Applications'), findsOneWidget);
      expect(find.text('Unknown'), findsNothing);
      await tester.tap(find.text('Signal'));
      await tester.pumpAndSettle();
      expect(find.text('v42'), findsOneWidget);
      expect(find.text('Deployment history'), findsOneWidget);
      expect(find.text('Succeeded'), findsOneWidget);
      expect(find.text('Update'), findsOneWidget);
      expect(find.text('Delete'), findsNothing);
      expect(find.text('Android releases'), findsNothing);
      await tester.pageBack();
      await tester.pumpAndSettle();
      await tester.tap(find.byTooltip('Sign out'));
      await tester.pumpAndSettle();
      expect(find.text('Continue with Google'), findsOneWidget);
    });
  }

  testWidgets(
    'the generic shell cannot mount Internal without its feature registry',
    (tester) async {
      await tester.pumpWidget(
        SuncoastApp(
          profile: internalProfile,
          registeredModules: const {},
          shell: _Shell(),
          initiallySignedIn: true,
          configuration: {
            'version': 1,
            'modules': [
              {'id': 'internal.apps', 'label': 'Apps'},
            ],
          },
        ),
      );
      expect(find.text('No sections are configured.'), findsOneWidget);
      expect(find.text('Apps'), findsNothing);
    },
  );
}
