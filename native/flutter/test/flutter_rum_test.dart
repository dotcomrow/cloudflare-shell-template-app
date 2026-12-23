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

  test('emits a trace resource only for the sampled session', () async {
    final events = <Map<String, dynamic>>[];
    final delivered = Completer<void>();
    final rum = FlutterRum.fromConfiguration(
      profile,
      configuration(),
      send: (_, body) async {
        events.add(jsonDecode(body) as Map<String, dynamic>);
        if (events.length == 3) delivered.complete();
      },
    )!;
    const traceId = '1234567890abcdef1234567890abcdef';
    rum.graphqlTiming(
      const Duration(milliseconds: 12),
      succeeded: true,
      receipt: {
        'status': 'accepted',
        'trace_id': traceId,
        'rum_session_id': rum.sessionId,
      },
    );
    rum.graphqlTiming(
      Duration.zero,
      succeeded: true,
      receipt: {
        'status': 'accepted',
        'trace_id': traceId,
        'rum_session_id': 'different-session',
      },
    );
    await delivered.future;
    expect(events.map((event) => event['type']), [
      'resource',
      'action',
      'action',
    ]);
    expect(events.first['_o2'], {'trace_id': traceId});
    expect(events.first['session']['id'], rum.sessionId);
    expect(events.first['resource']['duration'], 12000000);
  });

  test('labels sampled sessions and separates different login identities', () async {
    String jwt(Map<String, Object?> claims) =>
        'header.${base64Url.encode(utf8.encode(jsonEncode(claims)))}.signature';
    final first = FlutterRumUser.fromExchange({
      'id_token': jwt({'sub': 'keycloak-id', 'name': 'Preview Tester'}),
      'access_token': jwt({
        'suncoast_identity_id': 'stable-test-id',
        'email': 'test@example.test',
        'groups': ['private-group'],
      }),
    });
    expect(first?.fields, {
      'id': 'stable-test-id',
      'name': 'Preview Tester',
      'email': 'test@example.test',
    });
    expect(
      FlutterRumUser.fromExchange({'id_token': 'bad.token.value'}),
      isNull,
    );
    final second = FlutterRumUser.fromExchange({'subject': 'another-account'});
    final events = <Map<String, dynamic>>[];
    final delivered = Completer<void>();
    final rum = FlutterRum.fromConfiguration(
      profile,
      configuration(),
      send: (_, body) async {
        events.add(jsonDecode(body) as Map<String, dynamic>);
        if (events.length == 4) delivered.complete();
      },
    )!;
    rum.setUser(first);
    rum.showScreen('internal.apps');
    rum.reportError(framework: false);
    rum.setUser(null);
    rum.showScreen('sign-in');
    rum.setUser(second);
    rum.showScreen('internal.apps');
    await delivered.future;
    expect(events[0]['usr'], first?.fields);
    expect(events[1]['usr'], first?.fields);
    expect(events[2]['usr'], isNull);
    expect(events[3]['usr'], {'id': 'another-account'});
    expect(events[0]['session']['id'], isNot(events[3]['session']['id']));
    expect(jsonEncode(events), isNot(contains('private-group')));
  });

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
