import 'dart:convert';
import 'dart:io';

import 'package:crypto/crypto.dart';

import 'native_profile.dart';

Future<NativeAuthorization> signInOnWindows(
  NativeProfile profile, {
  required Future<bool> Function(Uri) openBrowser,
  Duration timeout = const Duration(minutes: 5),
}) async {
  final state = NativeProfile.newState().replaceAll('=', '');
  final verifier = NativeProfile.newState().replaceAll('=', '');
  final challenge = base64Url
      .encode(sha256.convert(ascii.encode(verifier)).bytes)
      .replaceAll('=', '');
  final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
  final callback = Uri(
    scheme: 'http',
    host: InternetAddress.loopbackIPv4.address,
    port: server.port,
    path: NativeProfile.callbackPath,
    queryParameters: {'native_state': state},
  );
  try {
    final authorize = Uri.https(profile.gatewayHost, '/start', {
      'app': profile.appSlug,
      'return_to': callback.toString(),
      'code_challenge': challenge,
      'code_challenge_method': 'S256',
    });
    if (!await openBrowser(authorize)) {
      throw StateError('Could not open the system browser.');
    }
    final code = await _receiveCode(server, callback, state).timeout(timeout);
    return NativeAuthorization(code, codeVerifier: verifier);
  } finally {
    await server.close(force: true);
  }
}

Future<String> _receiveCode(
  HttpServer server,
  Uri callback,
  String state,
) async {
  await for (final request in server) {
    final response = request.response;
    response.headers.set(HttpHeaders.cacheControlHeader, 'no-store');
    response.headers.set('Referrer-Policy', 'no-referrer');
    response.headers.contentType = ContentType.text;
    if (request.method != 'GET') {
      response.statusCode = HttpStatus.methodNotAllowed;
      await response.close();
      continue;
    }
    String code;
    try {
      code = confirmedCallbackCode(request.requestedUri, callback, state);
    } on FormatException {
      response.statusCode = HttpStatus.notFound;
      await response.close();
      continue;
    }
    response.write('You can close this tab and return to the app.');
    await response.close();
    return code;
  }
  throw StateError('Sign-in closed before the browser returned.');
}
