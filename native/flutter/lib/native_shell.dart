import 'dart:convert';
import 'dart:io';

import 'package:flutter_web_auth_2/flutter_web_auth_2.dart';

import 'graphql_channel.dart';
import 'native_profile.dart';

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
  bool get supportsSignIn =>
      Platform.isAndroid || Platform.isIOS || Platform.isMacOS;

  @override
  Future<void> signIn() async {
    if (!supportsSignIn) throw StateError('Sign-in is unavailable.');
    signOut();
    final generation = _generation;
    final state = NativeProfile.newState();
    final result = await FlutterWebAuth2.authenticate(
      url: NativeProfile.signInUrl(state).toString(),
      callbackUrlScheme: 'https',
      options: const FlutterWebAuth2Options(
        httpsHost: NativeProfile.host,
        httpsPath: NativeProfile.callbackPath,
        useWebview: false,
      ),
    );
    final code = NativeProfile.callbackCode(Uri.parse(result), state);
    if (generation != _generation) return;
    final token = await _exchange(code);
    if (generation == _generation) {
      _graphql = GraphqlChannel(NativeProfile.graphql, token);
    }
  }

  Future<String> _exchange(String code) async {
    const timeout = Duration(seconds: 15);
    final client = HttpClient()..connectionTimeout = timeout;
    try {
      final request = await client
          .postUrl(NativeProfile.exchange)
          .timeout(timeout);
      request.followRedirects = false;
      request.headers.contentType = ContentType.json;
      request.headers.set('Origin', 'https://${NativeProfile.host}');
      request.write(
        jsonEncode({
          'code': code,
          'app_slug': NativeProfile.appSlug,
          'request_hasura_claims': true,
        }),
      );
      final response = await request.close().timeout(timeout);
      if (response.statusCode != HttpStatus.ok) {
        throw StateError('Sign-in exchange failed.');
      }
      final data = jsonDecode(
        await response.transform(utf8.decoder).join().timeout(timeout),
      );
      final token = data is Map ? data['access_token'] : null;
      if (token is! String || token.isEmpty) {
        throw StateError('Sign-in exchange returned no credential.');
      }
      return token;
    } finally {
      client.close(force: true);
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
