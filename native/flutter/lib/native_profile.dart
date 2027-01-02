import 'dart:convert';
import 'dart:math';

final class NativeProfile {
  const NativeProfile({
    required this.appSlug,
    required this.host,
    required this.gatewayHost,
    required this.displayName,
    required this.webCallbackPath,
  });

  final String appSlug;
  final String host;
  final String gatewayHost;
  final String displayName;
  final String webCallbackPath;

  static const callbackPath = '/auth/callback';
  Uri get graphql => Uri(scheme: 'wss', host: host, path: '/graphql');
  Uri get moduleConfiguration =>
      Uri.https(host, '/.well-known/suncoast-modules.json');
  Uri get startupImage => Uri.https(host, '/api/cms/splash-image', {
    'width': '768',
    'height': '768',
  });
  Uri get exchange => Uri.https(gatewayHost, '/v1/auth/exchange');

  static String newState() {
    final random = Random.secure();
    return base64UrlEncode(List.generate(32, (_) => random.nextInt(256)));
  }

  Uri signInUrl(String state, {String path = callbackPath}) =>
      Uri.https(gatewayHost, '/start', {
        'app': appSlug,
        'return_to': Uri.https(host, path, {'native_state': state}).toString(),
      });

  String callbackCode(
    Uri callback,
    String state, {
    String path = callbackPath,
  }) => confirmedCallbackCode(callback, Uri.https(host, path), state);
}

final class NativeAuthorization {
  const NativeAuthorization(this.code, {this.codeVerifier});

  final String code;
  final String? codeVerifier;
}

String confirmedCallbackCode(Uri callback, Uri expected, String state) {
  final parameters = callback.queryParametersAll;
  final states = parameters['native_state'];
  final codes = parameters['gateway_code'];
  if (callback.scheme != expected.scheme ||
      callback.host != expected.host ||
      callback.port != expected.port ||
      callback.path != expected.path ||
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
