import 'dart:async';
import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:suncoast_flutter_shell/flutter_rum.dart';
import 'package:suncoast_flutter_shell/native_profile.dart';

const profile = NativeProfile(
  appSlug: 'internal-preview',
  host: 'internal-preview.example.test',
  gatewayHost: 'login.example.test',
  displayName: 'Internal Preview',
  webCallbackPath: '/flutter/',
);

Map<String, Object?> configuration({int rate = 100}) => {
  'version': 1,
  'rum': {
    'application_id': 'flutter-preview',
    'sample_rate': rate,
    'environment': 'preview',
    'endpoint': 'https://ignored.example.test',
  },
};

void main() {
  test(
    'sends view, startup, GraphQL timing and error to app-owned intake',
    () async {
      final events = <Map<String, dynamic>>[];
      final delivered = Completer<void>();
      final rum = FlutterRum.fromConfiguration(
        profile,
        configuration(),
        send: (endpoint, body) async {
          expect(
            endpoint.toString(),
            'https://internal-preview.example.test/api/log/events/v1/rum',
          );
          events.add(jsonDecode(body) as Map<String, dynamic>);
          if (events.length == 4) delivered.complete();
        },
      )!;
      rum.showScreen('internal.apps');
      rum.showScreen('internal.apps');
      rum.startup(const Duration(milliseconds: 10));
      rum.graphqlTiming(const Duration(milliseconds: 50), succeeded: false);
      rum.reportError(framework: true);
      await delivered.future;

      expect(events.map((event) => event['type']), [
        'view',
        'action',
        'action',
        'error',
      ]);
      expect(
        events.map((event) => event['session']['id']).toSet(),
        hasLength(1),
      );
      expect(events.map((event) => event['view']['id']).toSet(), hasLength(1));
      expect(events.first['application']['id'], 'flutter-preview');
      expect(events.first['env'], 'preview');
      expect(events.first['view']['name'], 'internal.apps');
      expect(events[1]['action']['target']['name'], 'app_start');
      expect(events[2]['action']['loading_time'], 50000000);
      expect(events[2]['context']['succeeded'], false);
      expect(
        events.last['error']['message'],
        'Uncaught Flutter framework error',
      );
    },
  );

  test('requires valid Directus configuration and positive sampling', () {
    expect(FlutterRum.fromConfiguration(profile, null), isNull);
    expect(
      FlutterRum.fromConfiguration(profile, configuration(rate: 0)),
      isNull,
    );
    expect(
      FlutterRum.fromConfiguration(profile, configuration(rate: 101)),
      isNull,
    );
  });

  test('bounds pending events while the connection is slow', () async {
    final release = Completer<void>();
    final drained = Completer<void>();
    var sent = 0;
    final rum = FlutterRum.fromConfiguration(
      profile,
      configuration(),
      send: (_, _) async {
        sent++;
        if (sent == 1) await release.future;
        if (sent == 21) drained.complete();
      },
    )!;
    for (var event = 0; event < 100; event++) {
      rum.graphqlTiming(Duration.zero, succeeded: true);
    }
    expect(sent, 1);
    release.complete();
    await drained.future;
    expect(sent, 21);
  });
}
