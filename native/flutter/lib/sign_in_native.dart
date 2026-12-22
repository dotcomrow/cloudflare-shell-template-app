import 'dart:io';

import 'package:flutter_web_auth_2/flutter_web_auth_2.dart';

import 'native_profile.dart';

bool supportsSignIn(NativeProfile profile) =>
    Platform.isAndroid || Platform.isIOS || Platform.isMacOS;

Future<String> signIn(NativeProfile profile) async {
  final state = NativeProfile.newState();
  final result = await FlutterWebAuth2.authenticate(
    url: profile.signInUrl(state).toString(),
    callbackUrlScheme: 'https',
    options: FlutterWebAuth2Options(
      httpsHost: profile.host,
      httpsPath: NativeProfile.callbackPath,
      useWebview: false,
    ),
  );
  return profile.callbackCode(Uri.parse(result), state);
}

String? resumeSignIn(NativeProfile profile) => null;
