import 'dart:ui';

import 'package:flutter_test/flutter_test.dart';
import 'package:preview/main.dart';
import 'package:preview/native_shell.dart';

class _Shell implements ShellServices {
  @override
  bool get supportsSignIn => true;

  @override
  Future<void> signIn() async {}

  @override
  Future<List<AppRecord>> loadApps() async => [
    const AppRecord('Internal Preview', 'internal-preview', 'active'),
    const AppRecord('Signal', 'research', 'active'),
  ];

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
      await tester.pumpWidget(InternalPreview(shell: _Shell()));
      await tester.tap(find.text('Continue with Google'));
      await tester.pumpAndSettle();
      expect(find.text('Apps'), findsOneWidget);
      expect(find.text('Signal'), findsOneWidget);
      await tester.tap(find.byTooltip('Sign out'));
      await tester.pumpAndSettle();
      expect(find.text('Continue with Google'), findsOneWidget);
    });
  }
}
