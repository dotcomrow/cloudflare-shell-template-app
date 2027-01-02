import 'dart:io';

import 'package:flutter_web_auth_2/flutter_web_auth_2.dart';
import 'package:url_launcher/url_launcher.dart';

import 'native_profile.dart';
import 'sign_in_windows.dart';

bool supportsSignIn(NativeProfile profile) =>
    Platform.isAndroid ||
    Platform.isIOS ||
    Platform.isMacOS ||
    Platform.isWindows;

Future<NativeAuthorization> signIn(NativeProfile profile) async {
  if (Platform.isWindows) {
    return signInOnWindows(
      profile,
      openBrowser: (url) =>
          launchUrl(url, mode: LaunchMode.externalApplication),
    );
  }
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
  return NativeAuthorization(profile.callbackCode(Uri.parse(result), state));
}

NativeAuthorization? resumeSignIn(NativeProfile profile) => null;
