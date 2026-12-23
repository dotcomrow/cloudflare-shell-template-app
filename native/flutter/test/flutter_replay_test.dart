import 'dart:convert';
import 'dart:io';
import 'dart:ui' as ui;

import 'package:flutter/foundation.dart'
    show debugDefaultTargetPlatformOverride;
import 'package:flutter/rendering.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:material_ui/material_ui.dart';
import 'package:suncoast_flutter_shell/flutter_replay_recorder.dart';
import 'package:suncoast_flutter_shell/flutter_replay_visual.dart';
import 'package:suncoast_flutter_shell/flutter_rum.dart';
import 'package:suncoast_flutter_shell/native_profile.dart';
import 'package:suncoast_ui/replay_mask.dart';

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
  testWidgets(
    'visual replay keeps ordinary values and removes standard sensitive fields',
    (tester) async {
      final key = GlobalKey();
      final value = TextEditingController(text: 'editable value');
      final password = TextEditingController(text: 'dummy password');
      final securityCode = TextEditingController(text: '123');
      addTearDown(value.dispose);
      addTearDown(password.dispose);
      addTearDown(securityCode.dispose);
      const publicText = Color(0xff0e91a4);
      const selectableText = Color(0xff3f894a);
      const enteredText = Color(0xffe86714);
      const displayedEmail = Color(0xffb8275d);
      const passwordColor = Color(0xff0369a1);
      const cardCodeColor = Color(0xffa11149);
      const cardNumberColor = Color(0xff9b5b29);
      const annotatedContent = Color(0xff741fba);
      const maskColor = Color(0xff273348);

      await tester.pumpWidget(
        MaterialApp(
          home: Align(
            alignment: Alignment.topLeft,
            child: RepaintBoundary(
              key: key,
              child: Material(
                color: Colors.white,
                child: SizedBox(
                  width: 350,
                  height: 510,
                  child: Padding(
                    padding: const EdgeInsets.all(24),
                    child: Column(
                      spacing: 18,
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        const Text(
                          'Apps',
                          style: TextStyle(color: publicText, fontSize: 18),
                        ),
                        const SelectableText(
                          'Deployment history',
                          style: TextStyle(color: selectableText),
                        ),
                        TextField(
                          controller: value,
                          style: const TextStyle(color: enteredText),
                        ),
                        const ExcludeSemantics(
                          child: Text(
                            'test@example.test',
                            style: TextStyle(color: displayedEmail),
                          ),
                        ),
                        TextField(
                          controller: password,
                          obscureText: true,
                          style: const TextStyle(color: passwordColor),
                        ),
                        TextField(
                          controller: securityCode,
                          autofillHints: const [
                            AutofillHints.creditCardSecurityCode,
                          ],
                          style: const TextStyle(color: cardCodeColor),
                        ),
                        const Text(
                          '4242 4242 4242 4242',
                          style: TextStyle(color: cardNumberColor),
                        ),
                        Transform.rotate(
                          angle: 0.13,
                          child: SuncoastReplayMask(
                            child: ColoredBox(
                              color: annotatedContent,
                              child: SizedBox(width: 160, height: 32),
                            ),
                          ),
                        ),
                      ],
                    ),
                  ),
                ),
              ),
            ),
          ),
        ),
      );
      final boundary =
          key.currentContext!.findRenderObject()! as RenderRepaintBoundary;
      final pixels = await tester.runAsync(() async {
        final colors = [
          publicText,
          selectableText,
          enteredText,
          displayedEmail,
          passwordColor,
          cardCodeColor,
          cardNumberColor,
          annotatedContent,
          maskColor,
        ];
        final original = await boundary.toImage(
          pixelRatio: 960 / boundary.size.height,
        );
        final originalPixels = await _colorCounts(original, colors);
        original.dispose();

        final frame = await captureVisualReplay(key.currentContext!, 1000, [
          const Offset(300, 490),
        ]);
        expect(frame, isNotNull);
        expect(frame!.wireframes.map((entry) => entry['type']), [
          'image',
          'shape',
        ]);

        final uploads = <http.MultipartRequest>[];
        final rum = _rum(uploads);
        expect(await rum.sendReplay(rum.replayContext, 0, [frame]), true);
        final received = await _decode(uploads.single);
        final records = received['records'] as List;
        final uploaded =
            records.last['data']['wireframes'][0]['base64'] as String;
        final codec = await ui.instantiateImageCodec(base64Decode(uploaded));
        final image = (await codec.getNextFrame()).image;
        try {
          return (originalPixels, await _colorCounts(image, colors));
        } finally {
          image.dispose();
          codec.dispose();
        }
      });

      expect(pixels, isNotNull);
      final (original, replay) = pixels!;
      for (final color in [
        publicText,
        selectableText,
        enteredText,
        displayedEmail,
      ]) {
        expect(original[color], greaterThan(0));
        expect(replay[color], original[color]);
      }
      for (final color in [
        passwordColor,
        cardCodeColor,
        cardNumberColor,
        annotatedContent,
      ]) {
        expect(original[color], greaterThan(0));
        expect(replay[color], 0);
      }
      expect(replay[maskColor], greaterThan(0));
    },
  );

  testWidgets(
    'a backdrop effect falls back to geometry when it could reveal a private region',
    (tester) async {
      final key = GlobalKey();
      await tester.pumpWidget(
        RepaintBoundary(
          key: key,
          child: BackdropFilter(
            filter: ui.ImageFilter.blur(sigmaX: 2, sigmaY: 2),
            child: const SuncoastReplayMask(
              child: ColoredBox(color: Colors.white),
            ),
          ),
        ),
      );
      expect(
        await tester.runAsync(
          () => captureVisualReplay(key.currentContext!, 1000, []),
        ),
        isNull,
      );
    },
  );
}

Future<Map<Color, int>> _colorCounts(ui.Image image, List<Color> colors) async {
  final data = (await image.toByteData())!;
  // Raw image bytes are RGBA, in big-endian byte order.
  final rgbaToColor = {
    for (final color in colors)
      (color.toARGB32() << 8) & 0xffffffff | 0xff: color,
  };
  final counts = {for (final color in colors) color: 0};
  for (var offset = 0; offset < data.lengthInBytes; offset += 4) {
    if (rgbaToColor[data.getUint32(offset)] case final color?) {
      counts[color] = counts[color]! + 1;
    }
  }
  return counts;
}
