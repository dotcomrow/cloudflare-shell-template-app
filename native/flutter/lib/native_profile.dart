import 'dart:convert';
import 'dart:math';

final class NativeProfile {
  static const moduleFamily = String.fromEnvironment(
    'SUNCOAST_MODULE_FAMILY',
    defaultValue: 'internal',
  );

  static const appSlug = String.fromEnvironment(
    'SUNCOAST_APP_SLUG',
    defaultValue: 'internal-preview',
  );
  static const host = String.fromEnvironment(
    'SUNCOAST_APP_HOST',
    defaultValue: 'internal-preview.suncoast.systems',
  );
  static const gatewayHost = String.fromEnvironment(
    'SUNCOAST_GATEWAY_HOST',
    defaultValue: 'login-internal.suncoast.systems',
  );
  static const displayName = String.fromEnvironment(
    'SUNCOAST_DISPLAY_NAME',
    defaultValue: 'Suncoast Internal Preview',
  );
  static const callbackPath = '/auth/callback';
  static final graphql = Uri(scheme: 'wss', host: host, path: '/graphql');
  static final moduleConfiguration = Uri.https(
    host,
    '/.well-known/suncoast-modules.json',
  );
  static final exchange = Uri.https(gatewayHost, '/v1/auth/exchange');

  static String newState() {
    final random = Random.secure();
    return base64UrlEncode(List.generate(32, (_) => random.nextInt(256)));
  }

  static Uri signInUrl(String state, {String path = callbackPath}) =>
      Uri.https(gatewayHost, '/start', {
        'app': appSlug,
        'return_to': Uri.https(host, path, {'native_state': state}).toString(),
      });

  static String callbackCode(
    Uri callback,
    String state, {
    String path = callbackPath,
  }) {
    final parameters = callback.queryParametersAll;
    final states = parameters['native_state'];
    final codes = parameters['gateway_code'];
    if (callback.scheme != 'https' ||
        callback.host != host ||
        callback.port != 443 ||
        callback.path != path ||
        callback.userInfo.isNotEmpty ||
        callback.hasFragment ||
        states?.length != 1 ||
        states?.single != state ||
        codes?.length != 1 ||
        codes!.single.isEmpty ||
        parameters.containsKey('error')) {
      throw const FormatException('Sign-in could not be confirmed.');
    }
    return codes.single;
  }
}
