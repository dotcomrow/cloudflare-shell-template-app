import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:crypto/crypto.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:suncoast_flutter_shell/native_profile.dart';
import 'package:suncoast_flutter_shell/sign_in_windows.dart';

const profile = NativeProfile(
  appSlug: 'sample-preview',
  host: 'preview.example.test',
  gatewayHost: 'login.example.test',
  displayName: 'Example',
  webCallbackPath: '/flutter/',
);

void main() {
  test(
    'Windows uses the system browser and rejects unrelated callbacks',
    () async {
      final browser = Completer<void>();
      late String challenge;
      final result = await signInOnWindows(
        profile,
        openBrowser: (authorize) async {
          expect(authorize.origin, 'https://login.example.test');
          expect(authorize.queryParameters['app'], 'sample-preview');
          expect(authorize.queryParameters['code_challenge_method'], 'S256');
          challenge = authorize.queryParameters['code_challenge']!;
          final callback = Uri.parse(authorize.queryParameters['return_to']!);
          expect(callback.host, '127.0.0.1');
          expect(callback.hasPort, isTrue);
          expect(callback.path, NativeProfile.callbackPath);
          unawaited(() async {
            final client = HttpClient();
            Future<int> send(Uri uri) async {
              final response = await (await client.getUrl(uri)).close();
              await response.drain<void>();
              return response.statusCode;
            }

            try {
              expect(
                await send(callback.replace(path: '/other')),
                HttpStatus.notFound,
              );
              expect(
                await send(
                  callback.replace(
                    queryParameters: {
                      'native_state': 'wrong',
                      'gateway_code': 'wrong',
                    },
                  ),
                ),
                HttpStatus.notFound,
              );
              expect(
                await send(
                  callback.replace(
                    queryParameters: {
                      ...callback.queryParameters,
                      'gateway_code': 'desktop.fixture',
                    },
                  ),
                ),
                HttpStatus.ok,
              );
              browser.complete();
            } catch (error, stack) {
              browser.completeError(error, stack);
            } finally {
              client.close(force: true);
            }
          }());
          return true;
        },
        timeout: const Duration(seconds: 5),
      );
      await browser.future;
      expect(result.code, 'desktop.fixture');
      final verifier = result.codeVerifier!;
      expect(verifier, isNot(challenge));
      expect(
        base64Url
            .encode(sha256.convert(ascii.encode(verifier)).bytes)
            .replaceAll('=', ''),
        challenge,
      );
    },
  );

  test('a closed browser leaves the Windows listener available for a fresh sign-in', () async {
    for (var attempt = 0; attempt < 2; attempt++) {
      await expectLater(
        signInOnWindows(profile, openBrowser: (_) async => false),
        throwsStateError,
      );
    }
  });
}
