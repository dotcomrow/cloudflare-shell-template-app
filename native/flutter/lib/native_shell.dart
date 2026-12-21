import 'dart:convert';

import 'graphql_channel.dart';
import 'native_profile.dart';
import 'shell_http.dart';
import 'sign_in_native.dart'
    if (dart.library.js_interop) 'sign_in_web.dart'
    as platform;

abstract interface class ShellServices {
  bool get supportsSignIn;
  Future<void> signIn();
  Future<List<AppRecord>> loadApps();
  void signOut();
}

final class NativeShell implements ShellServices {
  GraphqlChannel? _graphql;
  var _generation = 0;

  @override
  bool get supportsSignIn => platform.supportsSignIn;

  @override
  Future<void> signIn() async {
    if (!supportsSignIn) throw StateError('Sign-in is unavailable.');
    signOut();
    final generation = _generation;
    final code = await platform.signIn();
    await _connect(code, generation);
  }

  Future<bool> resumeSignIn() async {
    final code = platform.resumeSignIn();
    if (code == null) return false;
    await _connect(code, _generation);
    return _graphql != null;
  }

  Future<void> _connect(String code, int generation) async {
    if (generation != _generation) return;
    final data = await readShellJson(
      NativeProfile.exchange,
      body: {
        'code': code,
        'app_slug': NativeProfile.appSlug,
        'request_hasura_claims': true,
      },
    );
    final token = data is Map ? data['access_token'] : null;
    if (token is! String || token.isEmpty) {
      throw StateError('Sign-in exchange returned no credential.');
    }
    if (generation == _generation) {
      _graphql = GraphqlChannel(NativeProfile.graphql, token);
    }
  }

  @override
  Future<List<AppRecord>> loadApps() async {
    final graphql = _graphql;
    if (graphql == null) throw const GraphqlFailure();
    final data = await graphql.execute(
      r'''
      mutation PlatformManagementAction($input: json!) {
        platformManagementAction: gravitee_directus_api_readitemsplatformapps(input: $input)
      }
      ''',
      {
        'input': {
          'query': {
            'fields': 'app_key,display_name,deployment_status,keycloak_realm',
            'sort': 'keycloak_realm,app_key',
            'limit': 500,
          },
        },
      },
    );
    return AppRecord.parseList(data['platformManagementAction']);
  }

  @override
  void signOut() {
    _generation++;
    _graphql?.close();
    _graphql = null;
  }
}

final class AppRecord {
  const AppRecord(this.name, this.key, this.status);

  final String name;
  final String key;
  final String status;

  static List<AppRecord> parseList(Object? value) {
    for (var depth = 0; depth < 6; depth++) {
      if (value is List) {
        return [
          for (final row in value.whereType<Map<String, dynamic>>())
            if (row['app_key'] case final String key when key.isNotEmpty)
              AppRecord(
                _text(row['display_name'], key),
                key,
                _text(row['deployment_status'], 'Unknown'),
              ),
        ];
      }
      if (value is String) {
        value = jsonDecode(value);
        continue;
      }
      if (value is! Map) break;
      value =
          value['body'] ??
          value['response'] ??
          value['result'] ??
          value['payload'] ??
          value['data'] ??
          value['items'] ??
          value['records'] ??
          value['rows'];
    }
    throw const GraphqlFailure();
  }

  static String _text(Object? value, String fallback) =>
      value is String && value.trim().isNotEmpty ? value.trim() : fallback;
}
