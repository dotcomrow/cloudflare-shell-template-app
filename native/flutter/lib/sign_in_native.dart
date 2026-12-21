import 'dart:io';

import 'package:flutter_web_auth_2/flutter_web_auth_2.dart';

import 'native_profile.dart';

bool get supportsSignIn =>
    Platform.isAndroid || Platform.isIOS || Platform.isMacOS;

Future<String> signIn() async {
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
  return NativeProfile.callbackCode(Uri.parse(result), state);
}

String? resumeSignIn() => null;
