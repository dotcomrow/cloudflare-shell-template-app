import 'dart:convert';
import 'dart:io';

import 'package:flutter/foundation.dart'
    show debugDefaultTargetPlatformOverride;
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:material_ui/material_ui.dart';
import 'package:suncoast_flutter_shell/flutter_replay_recorder.dart';
import 'package:suncoast_flutter_shell/flutter_rum.dart';
import 'package:suncoast_flutter_shell/native_profile.dart';

const _profile = NativeProfile(
  appSlug: 'example-preview',
  host: 'example-preview.test',
  gatewayHost: 'login.example.test',
  displayName: 'Example',
  webCallbackPath: '/flutter/',
);
const _traceId = '1234567890abcdef1234567890abcdef';

FlutterRum _rum(
  List<http.MultipartRequest> uploads, {
  List<Map<String, dynamic>>? events,
  bool enabled = true,
}) => FlutterRum.fromConfiguration(
  _profile,
  {
    'version': 1,
    'rum': {
      'application_id': 'example-preview',
      'environment': 'preview',
      'sample_rate': 100,
      'session_replay': enabled,
    },
  },
  send: (_, body) async {
    events?.add(jsonDecode(body) as Map<String, dynamic>);
  },
  sendReplay: (request) async {
    uploads.add(request);
    return true;
  },
)!;

Map<String, dynamic> _metadata(http.MultipartRequest request) =>
    jsonDecode(request.fields['event']!) as Map<String, dynamic>;

Future<Map<String, dynamic>> _decode(http.MultipartRequest request) async {
  final compressed = await request.files.single.finalize().toBytes();
  return jsonDecode(utf8.decode(zlib.decode(compressed)))
      as Map<String, dynamic>;
}

const _frame = (
  timestamp: 1000,
  width: 320,
  height: 190,
  wireframes: <Map<String, Object?>>[],
);

void main() {
  tearDown(() => debugDefaultTargetPlatformOverride = null);

  test(
    'native replay and the GraphQL trace use the same RUM session and view',
    () async {
      for (final (platform, source) in [
        (TargetPlatform.android, 'android'),
        (TargetPlatform.iOS, 'ios'),
        (TargetPlatform.macOS, 'flutter'),
        (TargetPlatform.windows, 'flutter'),
      ]) {
        debugDefaultTargetPlatformOverride = platform;
        final events = <Map<String, dynamic>>[];
        final uploads = <http.MultipartRequest>[];
        final rum = _rum(uploads, events: events);
        rum.showScreen('example.dashboard');
        final first = rum.replayContext;
        rum.graphqlTrace(Duration.zero, {
          'trace_id': _traceId,
          'rum_session_id': first.sessionId,
        });
        expect(await rum.sendReplay(first, 0, [_frame]), true);
        rum.showScreen('example.settings');
        final next = rum.replayContext;
        expect(await rum.sendReplay(next, 0, [_frame]), true);
        expect(await rum.sendReplay(next, 1, [_frame]), true);
        expect(uploads.map((request) => _metadata(request)['index_in_view']), [
          0,
          0,
          1,
        ]);

        final request = uploads.first;
        final metadata = _metadata(request);
        final trace = events.firstWhere((entry) => entry['type'] == 'resource');
        expect(metadata['session']['id'], first.sessionId);
        expect(trace['session']['id'], first.sessionId);
        expect(trace['view']['id'], metadata['view']['id']);
        expect(trace['_o2']['trace_id'], _traceId);
        expect(metadata['source'], source);
        expect(request.url.host, _profile.host);
        expect(
          request.url.queryParameters['o2forward'],
          '/rum/v1/default/replay',
        );
        expect(request.url.queryParameters.containsKey('o2-api-key'), isFalse);
        expect(events.last['session']['has_replay'], true);
        expect(next.sessionId, first.sessionId);
        expect(next.viewId, isNot(first.viewId));
      }
    },
  );

  test(
    'replay requires configuration and never uploads a previous identity',
    () async {
      debugDefaultTargetPlatformOverride = TargetPlatform.android;
      final uploads = <http.MultipartRequest>[];
      final disabled = _rum(uploads, enabled: false);
      expect(
        await disabled.sendReplay(disabled.replayContext, 0, [_frame]),
        false,
      );
      final rum = _rum(uploads);
      rum.setUser(FlutterRumUser.fromExchange({'subject': 'test-subject'}));
      final context = rum.replayContext;
      rum.setUser(null);
      expect(await rum.sendReplay(context, 0, [_frame]), false);
      expect(uploads, isEmpty);
    },
  );

  testWidgets('replays rendered routes and touches without recording text', (
    tester,
  ) async {
    // The real desktop runners exercise their own rendering engine.
    debugDefaultTargetPlatformOverride = Platform.isWindows
        ? TargetPlatform.windows
        : Platform.isMacOS
        ? TargetPlatform.macOS
        : TargetPlatform.android;
    final uploads = <http.MultipartRequest>[];
    final rum = _rum(uploads);
    rum.showScreen('example.first');
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
    await tester.pumpWidget(
      MaterialApp(
        builder: (_, child) => FlutterReplayRecorder(rum: rum, child: child!),
        home: Builder(
          builder: (context) => Scaffold(
            body: TextButton(
              onPressed: () {
                rum.showScreen('example.second');
                Navigator.of(context).push(
                  MaterialPageRoute<void>(
                    builder: (_) =>
                        const Scaffold(body: TextField(obscureText: true)),
                  ),
                );
              },
              child: const Text(
                'That confidential value must never be captured',
              ),
            ),
          ),
        ),
      ),
    );
    await tester.pump();
    await tester.tap(find.byType(TextButton));
    await tester.pumpAndSettle();
    await tester.runAsync(() async {
      await tester.pump(const Duration(seconds: 1));
      for (var tick = 0; tick < 10; tick++) {
        await tester.pump(const Duration(seconds: 1));
      }
      await Future<void>.delayed(const Duration(milliseconds: 200));
    });
    await tester.pumpWidget(const SizedBox.shrink());
    debugDefaultTargetPlatformOverride = null;
    expect(uploads, hasLength(2));
    expect(
      _metadata(uploads.first)['view']['id'],
      isNot(_metadata(uploads.last)['view']['id']),
    );
    final replays = await Future.wait(uploads.map(_decode));
    expect(jsonEncode(replays), contains("#2b6df6"));
    for (final wire in replays) {
      final serialized = jsonEncode(wire);
      expect(serialized, contains('shapeStyle'));
      expect(serialized, isNot(contains('confidential')));
      expect(serialized, isNot(contains('base64')));
      expect(serialized, isNot(contains('"type":"text"')));
      expect(serialized, contains('"type":10'));
    }
  });
}
