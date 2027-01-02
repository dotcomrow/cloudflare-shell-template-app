import 'dart:async';

import 'package:web/web.dart' as web;

import 'native_profile.dart';

const _stateKey = 'suncoast.flutter.sign-in-state';

bool supportsSignIn(NativeProfile profile) =>
    Uri.base.origin == 'https://${profile.host}' &&
    Uri.base.path == profile.webCallbackPath;

Future<NativeAuthorization> signIn(NativeProfile profile) {
  final state = NativeProfile.newState();
  web.window.sessionStorage.setItem(_stateKey, state);
  web.window.location.assign(
    profile.signInUrl(state, path: profile.webCallbackPath).toString(),
  );
  return Completer<NativeAuthorization>().future;
}

NativeAuthorization? resumeSignIn(NativeProfile profile) {
  final url = Uri.base;
  if (!supportsSignIn(profile) ||
      !url.queryParameters.containsKey('native_state')) {
    return null;
  }
  final state = web.window.sessionStorage.getItem(_stateKey);
  web.window.sessionStorage.removeItem(_stateKey);
  web.window.history.replaceState(null, '', profile.webCallbackPath);
  if (state == null) throw const FormatException('Missing sign-in state.');
  return NativeAuthorization(
    profile.callbackCode(url, state, path: profile.webCallbackPath),
  );
}
