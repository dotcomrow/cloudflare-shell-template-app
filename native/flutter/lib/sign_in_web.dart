import 'dart:async';

import 'package:web/web.dart' as web;

import 'native_profile.dart';

const _stateKey = 'suncoast.flutter.sign-in-state';
const _callbackPath = '/flutter/';

bool get supportsSignIn =>
    Uri.base.origin == 'https://${NativeProfile.host}' &&
    Uri.base.path == _callbackPath;

Future<String> signIn() {
  final state = NativeProfile.newState();
  web.window.sessionStorage.setItem(_stateKey, state);
  web.window.location.assign(
    NativeProfile.signInUrl(state, path: _callbackPath).toString(),
  );
  return Completer<String>().future;
}

String? resumeSignIn() {
  final url = Uri.base;
  if (!supportsSignIn || !url.queryParameters.containsKey('native_state')) {
    return null;
  }
  final state = web.window.sessionStorage.getItem(_stateKey);
  web.window.sessionStorage.removeItem(_stateKey);
  web.window.history.replaceState(null, '', _callbackPath);
  if (state == null) throw const FormatException('Missing sign-in state.');
  return NativeProfile.callbackCode(url, state, path: _callbackPath);
}
