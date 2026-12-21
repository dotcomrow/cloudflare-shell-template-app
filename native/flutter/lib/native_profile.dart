import 'dart:convert';
import 'dart:math';

final class NativeProfile {
  static const appSlug = 'internal-preview';
  static const host = 'internal-preview.suncoast.systems';
  static const gatewayHost = 'login-internal.suncoast.systems';
  static const callbackPath = '/auth/callback';
  static final graphql = Uri(scheme: 'wss', host: host, path: '/graphql');
  static final exchange = Uri.https(gatewayHost, '/v1/auth/exchange');

  static String newState() {
    final random = Random.secure();
    return base64UrlEncode(List.generate(32, (_) => random.nextInt(256)));
  }

  static Uri signInUrl(String state) => Uri.https(gatewayHost, '/start', {
    'app': appSlug,
    'return_to': Uri.https(host, callbackPath, {
      'native_state': state,
    }).toString(),
  });

  static String callbackCode(Uri callback, String state) {
    final parameters = callback.queryParametersAll;
    final states = parameters['native_state'];
    final codes = parameters['gateway_code'];
    if (callback.scheme != 'https' ||
        callback.host != host ||
        callback.port != 443 ||
        callback.path != callbackPath ||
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
