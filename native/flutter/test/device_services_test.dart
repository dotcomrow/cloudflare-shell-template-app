import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:suncoast_flutter_shell/suncoast_flutter_shell.dart';

const _profile = NativeProfile(
  appSlug: 'device-test',
  host: 'app.example.test',
  gatewayHost: 'login.example.test',
  displayName: 'Device test',
  webCallbackPath: '/flutter/',
);

Widget _app(Widget Function(BuildContext) build) => SuncoastApp(
  shell: _SignedInShell(),
  profile: _profile,
  initiallySignedIn: true,
  registeredModules: {
    'test.device': (label: 'Device', build: (_) => Builder(builder: build)),
  },
);

void main() {
  testWidgets('features observe lifecycle changes from the real shell host', (
    tester,
  ) async {
    final binding = tester.binding;
    binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
    await tester.pumpWidget(
      _app((context) {
        final lifecycle = DeviceServices.of(context).snapshot.lifecycle;
        return Text(lifecycle.name);
      }),
    );

    expect(find.text('resumed'), findsOneWidget);
    binding.handleAppLifecycleStateChanged(AppLifecycleState.inactive);
    binding.handleAppLifecycleStateChanged(AppLifecycleState.hidden);
    await tester.pump();
    expect(find.text('hidden'), findsOneWidget);

    binding.handleAppLifecycleStateChanged(AppLifecycleState.inactive);
    binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
    await tester.pump();
    expect(find.text('resumed'), findsOneWidget);
  });

  testWidgets('clipboard access is explicit and unavailable while inactive', (
    tester,
  ) async {
    final channel = SystemChannels.platform;
    final messenger = tester.binding.defaultBinaryMessenger;
    final calls = <String>[];
    messenger.setMockMethodCallHandler(channel, (call) async {
      calls.add(call.method);
      switch (call.method) {
        case 'Clipboard.setData':
          expect(call.arguments, {'text': 'sample'});
          return null;
        case 'Clipboard.getData':
          expect(call.arguments, Clipboard.kTextPlain);
          return {'text': 'sample'};
        default:
          return null;
      }
    });
    addTearDown(() => messenger.setMockMethodCallHandler(channel, null));
    final binding = tester.binding;
    binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
    late DeviceServices devices;
    await tester.pumpWidget(
      _app((context) {
        devices = DeviceServices.of(context);
        return const Text('Clipboard controls');
      }),
    );
    expect(calls.where((method) => method.startsWith('Clipboard.')), isEmpty);

    expect(await devices.copyText('sample'), DeviceActionStatus.completed);
    expect(await devices.pasteText(), (
      status: DeviceActionStatus.completed,
      text: 'sample',
    ));

    binding.handleAppLifecycleStateChanged(AppLifecycleState.inactive);
    expect((await devices.pasteText()).status, DeviceActionStatus.unavailable);
    expect(calls.where((method) => method == 'Clipboard.getData').length, 1);

    binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
    await tester.pumpWidget(const SizedBox.shrink());
    expect((await devices.pasteText()).status, DeviceActionStatus.unavailable);
  });

  testWidgets('reports clipboard failure and unsupported desktop haptics', (
    tester,
  ) async {
    debugDefaultTargetPlatformOverride = TargetPlatform.windows;
    addTearDown(() => debugDefaultTargetPlatformOverride = null);
    final binding = tester.binding;
    binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
    var haptics = 0;
    final messenger = binding.defaultBinaryMessenger;
    messenger.setMockMethodCallHandler(SystemChannels.platform, (call) async {
      if (call.method == 'Clipboard.getData') {
        throw PlatformException(code: 'clipboard_denied');
      }
      if (call.method == 'HapticFeedback.vibrate') haptics++;
      return null;
    });
    addTearDown(
      () => messenger.setMockMethodCallHandler(SystemChannels.platform, null),
    );
    late DeviceServices devices;
    await tester.pumpWidget(
      _app((context) {
        devices = DeviceServices.of(context);
        return const Text('Device controls');
      }),
    );
    expect(devices.snapshot.platform, DevicePlatform.windows);
    expect(await devices.pasteText(), (
      status: DeviceActionStatus.failed,
      text: null,
    ));
    expect(devices.snapshot.supportsSelectionFeedback, isFalse);
    expect(await devices.selectionFeedback(), DeviceActionStatus.unavailable);
    expect(haptics, 0);
  });

  testWidgets('requests selection feedback through the native platform', (
    tester,
  ) async {
    debugDefaultTargetPlatformOverride = TargetPlatform.android;
    addTearDown(() => debugDefaultTargetPlatformOverride = null);
    final binding = tester.binding;
    binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
    final haptics = <Object?>[];
    final messenger = binding.defaultBinaryMessenger;
    messenger.setMockMethodCallHandler(SystemChannels.platform, (call) async {
      if (call.method == 'HapticFeedback.vibrate') haptics.add(call.arguments);
      return null;
    });
    addTearDown(
      () => messenger.setMockMethodCallHandler(SystemChannels.platform, null),
    );
    late DeviceServices devices;
    await tester.pumpWidget(
      _app((context) {
        devices = DeviceServices.of(context);
        return const Text('Device controls');
      }),
    );
    expect(devices.snapshot.supportsSelectionFeedback, isTrue);
    expect(await devices.selectionFeedback(), DeviceActionStatus.completed);
    expect(haptics, ['HapticFeedbackType.selectionClick']);
  });
}

class _SignedInShell implements ShellServices {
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
