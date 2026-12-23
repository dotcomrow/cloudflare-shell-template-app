import 'dart:async';
import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:suncoast_flutter_shell/suncoast_flutter_shell.dart';

const profile = NativeProfile(
  appSlug: 'example-preview',
  host: 'preview.example.test',
  gatewayHost: 'login.example.test',
  displayName: 'Example Preview',
  webCallbackPath: '/flutter/',
);

void main() {
  testWidgets(
    'shows only the startup surface until the restored app is ready',
    (tester) async {
      final preparation = Completer<ShellStartupData>();
      var reveals = 0;
      await tester.pumpWidget(_app(preparation.future));
      expect(find.bySemanticsLabel('Starting application'), findsOneWidget);
      expect(find.text('Continue with Google'), findsNothing);
      expect(find.text('Test feature'), findsNothing);

      preparation.complete(
        ShellStartupData(signedIn: true, onRevealed: () => reveals++),
      );
      await tester.pumpAndSettle();
      expect(find.bySemanticsLabel('Starting application'), findsNothing);
      expect(find.text('Continue with Google'), findsNothing);
      expect(find.text('Test feature'), findsOneWidget);
      expect(reveals, 1);
    },
  );

  testWidgets('failed preparation still reveals the sign-in screen', (
    tester,
  ) async {
    final preparation = Completer<ShellStartupData>();
    await tester.pumpWidget(_app(preparation.future));
    preparation.completeError(StateError('Test setup failed'));
    await tester.pumpAndSettle();
    expect(find.bySemanticsLabel('Starting application'), findsNothing);
    expect(find.text('Continue with Google'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });
}

Widget _app(Future<ShellStartupData> preparation) => SuncoastApp(
  shell: _FixtureShell(),
  profile: profile,
  preparation: preparation,
  startupImage: Future.value(
    MemoryImage(
      base64Decode(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jA3sAAAAASUVORK5CYII=',
      ),
    ),
  ),
  registeredModules: {
    'example.feature': (
      label: 'Feature',
      build: (_) => const Text('Test feature'),
    ),
  },
);

class _FixtureShell implements ShellServices {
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
  }) async => {};
  @override
  Stream<Map<String, dynamic>> subscribe(
    String document,
    Map<String, dynamic> variables, {
    String? operationName,
  }) => const Stream.empty();
}
