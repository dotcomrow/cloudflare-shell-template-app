import 'dart:async';
import 'dart:collection';
import 'dart:convert';
import 'dart:math';

import 'package:flutter/foundation.dart';
import 'package:http/http.dart' as http;

import 'flutter_replay_upload.dart';
import 'native_profile.dart';

/// The same identity fields used by the web RUM SDK.
final class FlutterRumUser {
  const FlutterRumUser._(this.id, this.name, this.email);

  // The exchange is already authenticated. Read presentation claims here only
  // to label telemetry. They never grant access or affect GraphQL credentials.
  static FlutterRumUser? fromExchange(Map<Object?, Object?> exchange) {
    final access = _claims(exchange['access_token']);
    final identity = _claims(exchange['id_token']);
    String? claim(String key) => _text(identity[key]) ?? _text(access[key]);
    final email = claim('email');
    final username = claim('preferred_username');
    final id =
        claim('suncoast_identity_id') ??
        _text(exchange['subject']) ??
        claim('sub') ??
        email ??
        username;
    if (id == null) return null;
    return FlutterRumUser._(id, claim('name') ?? username, email);
  }

  static String? _text(Object? value) {
    if (value is! String) return null;
    final text = value.trim();
    return text.isEmpty || text.length > 512 ? null : text;
  }

  static Map<String, dynamic> _claims(Object? token) {
    if (token is! String || token.length > 128 * 1024) return const {};
    final parts = token.split('.');
    if (parts.length != 3) return const {};
    try {
      final value = jsonDecode(
        utf8.decode(base64Url.decode(base64Url.normalize(parts[1]))),
      );
      return value is Map<String, dynamic> ? value : const {};
    } on FormatException {
      return const {};
    }
  }

  final String id;
  final String? name;
  final String? email;

  Map<String, String> get fields => {'id': id, 'name': ?name, 'email': ?email};
}

/// Sends privacy-bounded Flutter events through the app's existing RUM intake.
final class FlutterRum {
  FlutterRum._(
    this._profile,
    this._appId,
    this._environment,
    this._send,
    this._replayEnabled,
    this.visualReplayConfigured,
    this._sendReplay,
  );

  static FlutterRum? fromConfiguration(
    NativeProfile profile,
    Object? configuration, {
    Future<void> Function(Uri endpoint, String body)? send,
    Future<bool> Function(http.MultipartRequest request)? sendReplay,
  }) {
    if (configuration is! Map || configuration['version'] != 1) return null;
    final rum = configuration['rum'];
    if (rum is! Map) return null;
    final appId = rum['application_id'];
    final environment = rum['environment'];
    final rate = rum['sample_rate'];
    if (appId is! String ||
        !RegExp(r'^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$').hasMatch(appId) ||
        (environment != 'preview' && environment != 'production') ||
        rate is! int ||
        rate < 1 ||
        rate > 100 ||
        Random().nextInt(100) >= rate) {
      return null;
    }
    return FlutterRum._(
      profile,
      appId,
      environment as String,
      send ?? _post,
      rum['session_replay'] == true,
      rum['session_replay_mode'] == 'visual',
      sendReplay ?? sendReplayUpload,
    );
  }

  static final _screenPattern = RegExp(r'^[a-z][a-z0-9.-]{0,63}$');
  static const _build = String.fromEnvironment('SUNCOAST_BUILD_VERSION');
  static const _maxPending = 20;
  static const _eventsPerMinute = 30;
  final NativeProfile _profile;
  final String _appId;
  final String _environment;
  final Future<void> Function(Uri, String) _send;
  final bool _replayEnabled;
  final bool visualReplayConfigured;
  final Future<bool> Function(http.MultipartRequest) _sendReplay;
  bool _hasReplay = false;
  final _pending = Queue<String>();
  var _sessionId = _identifier();
  String get sessionId => _sessionId;
  FlutterRumUser? _user;
  final _minute = Stopwatch()..start();
  var _count = 0;
  var _sending = false;
  var _viewId = _identifier();
  String? _screen;

  static String _identifier() {
    final random = Random.secure();
    final bytes = List.generate(16, (_) => random.nextInt(256));
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    final hex = bytes
        .map((byte) => byte.toRadixString(16).padLeft(2, '0'))
        .join();
    return '${hex.substring(0, 8)}-${hex.substring(8, 12)}-'
        '${hex.substring(12, 16)}-${hex.substring(16, 20)}-${hex.substring(20)}';
  }

  Map<String, String> get _view => {
    'id': _viewId,
    'name': _screen ?? 'startup',
    'url': Uri.https(_profile.host, _profile.webCallbackPath).toString(),
  };

  void setUser(FlutterRumUser? user) {
    if (_user != null && _user?.id != user?.id) {
      _hasReplay = false;
      _sessionId = _identifier();
      _viewId = _identifier();
      _screen = null;
    }
    _user = user;
  }

  void showScreen(String screen) {
    if (!_screenPattern.hasMatch(screen) || screen == _screen) return;
    _screen = screen;
    _viewId = _identifier();
    _record('view', {
      'view': {
        ..._view,
        'is_active': true,
        'time_spent': 0,
        'action': {'count': 0},
        'error': {'count': 0},
        'resource': {'count': 0},
        'long_task': {'count': 0},
      },
    });
  }

  String get _platform => kIsWeb ? 'web' : defaultTargetPlatform.name;

  String get _source => kIsWeb
      ? 'browser'
      : switch (defaultTargetPlatform) {
          TargetPlatform.android => 'android',
          TargetPlatform.iOS => 'ios',
          _ => 'flutter',
        };

  bool get replayEnabled =>
      _replayEnabled &&
      !kIsWeb &&
      const {
        TargetPlatform.android,
        TargetPlatform.iOS,
        TargetPlatform.macOS,
        TargetPlatform.windows,
      }.contains(defaultTargetPlatform);

  ReplayContext get replayContext => (sessionId: sessionId, viewId: _viewId);

  Future<bool> sendReplay(
    ReplayContext context,
    int segmentIndex,
    List<ReplayFrame> frames,
  ) async {
    if (!replayEnabled || context.sessionId != sessionId || frames.isEmpty) {
      return false;
    }
    try {
      final endpoint = Uri.https(_profile.host, '/api/log/events/v1/rum', {
        'o2forward': '/rum/v1/default/replay',
        'o2source': _source,
        'o2-evp-origin': 'suncoast-flutter',
      });
      final request = await buildReplayUpload(
        endpoint: endpoint,
        applicationId: _appId,
        source: _source,
        context: context,
        segmentIndex: segmentIndex,
        frames: frames,
      );
      if (context.sessionId != sessionId || !await _sendReplay(request)) {
        return false;
      }
      if (context.sessionId == sessionId && !_hasReplay) {
        _hasReplay = true;
        _action('session_replay_recorded', Duration.zero, true);
      }
      return true;
    } catch (_) {
      return false;
    }
  }

  void startup(Duration elapsed) => _action('app_start', elapsed, true);

  void graphqlTiming(
    Duration elapsed, {
    required bool succeeded,
    Object? receipt,
  }) {
    if (succeeded && receipt is Map && receipt['status'] == 'accepted') {
      graphqlTrace(elapsed, receipt);
    }
    _action('graphql_request', elapsed, succeeded);
  }

  void graphqlTrace(Duration elapsed, Object? correlation) {
    final traceId = correlation is Map ? correlation['trace_id'] : null;
    if (correlation is Map &&
        correlation['rum_session_id'] == sessionId &&
        traceId is String &&
        RegExp(r'^(?!0{32}$)[0-9a-f]{32}$').hasMatch(traceId)) {
      _record('resource', {
        '_o2': {'trace_id': traceId},
        'resource': {
          'id': traceId,
          'type': 'other',
          'url': Uri.https(_profile.host, '/graphql').toString(),
          'duration': elapsed.inMicroseconds * 1000,
        },
      });
    }
  }

  void reportError({required bool framework}) => _record('error', {
    'error': {
      'id': _identifier(),
      'source': 'custom',
      'type': framework ? 'FlutterFrameworkError' : 'FlutterRuntimeError',
      'message': framework
          ? 'Uncaught Flutter framework error'
          : 'Uncaught Flutter runtime error',
    },
  });

  void _action(String name, Duration elapsed, bool succeeded) => _record(
    'action',
    {
      'action': {
        'id': _identifier(),
        'type': 'custom',
        'target': {'name': name},
        'loading_time': elapsed.inMicroseconds * 1000,
      },
    },
    context: {'succeeded': succeeded},
  );

  void _record(
    String type,
    Map<String, Object?> fields, {
    Map<String, Object?> context = const {},
  }) {
    if (_minute.elapsed >= const Duration(minutes: 1)) {
      _minute.reset();
      _count = 0;
    }
    if (_count >= _eventsPerMinute || _pending.length >= _maxPending) return;
    _count++;
    _pending.add(
      jsonEncode({
        'date': DateTime.now().millisecondsSinceEpoch,
        'type': type,
        'service': _profile.appSlug,
        'env': _environment,
        'source': _source,
        if (_build.isNotEmpty) 'version': _build,
        'application': {'id': _appId},
        if (_user case final user?) 'usr': user.fields,
        'session': {'id': sessionId, 'type': 'user', 'has_replay': _hasReplay},
        'view': _view,
        'context': {
          'client': 'flutter',
          'client_platform': _platform,
          ...context,
        },
        '_dd': {'format_version': 2, if (type == 'view') 'document_version': 1},
        ...fields,
      }),
    );
    if (!_sending) unawaited(_drain());
  }

  Future<void> _drain() async {
    _sending = true;
    try {
      final endpoint = Uri.https(_profile.host, '/api/log/events/v1/rum');
      while (_pending.isNotEmpty) {
        await _send(endpoint, _pending.removeFirst());
      }
    } catch (_) {
      _pending.clear();
    } finally {
      _sending = false;
    }
  }

  static Future<void> _post(Uri endpoint, String body) async {
    final client = http.Client();
    try {
      final request = http.Request('POST', endpoint)
        ..followRedirects = false
        ..headers['Content-Type'] = 'application/json'
        ..body = '$body\n';
      final response = await client
          .send(request)
          .timeout(const Duration(seconds: 4));
      await response.stream.drain<void>().timeout(const Duration(seconds: 4));
      if (response.statusCode != 202) throw StateError('RUM delivery failed.');
    } finally {
      client.close();
    }
  }
}
