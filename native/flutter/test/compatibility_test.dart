import 'package:flutter_test/flutter_test.dart';
import 'package:suncoast_flutter_shell/module_config.dart';
import 'package:suncoast_flutter_shell/native_profile.dart';

const profile = NativeProfile(
  appSlug: 'example-preview',
  host: 'preview.example.test',
  gatewayHost: 'login.example.test',
  displayName: 'Example Preview',
  webCallbackPath: '/flutter/',
);

void main() {
  const compiled = {'example.apps': 'Apps'};
  const fallback = [(id: 'example.apps', label: 'Apps')];
  test(
    'version 1 clients ignore new modules and keep compatible configuration',
    () {
      expect(
        resolveModules({
          'version': 1,
          'modules': [
            {'id': 'example.future', 'label': 'Future feature'},
            {
              'id': 'example.apps',
              'label': 'Applications',
              'futureField': true,
            },
            {'id': 'example.apps', 'label': 'Duplicate'},
          ],
        }, compiled),
        [(id: 'example.apps', label: 'Applications')],
      );
      expect(resolveModules({'version': 2, 'modules': []}, compiled), fallback);
      expect(
        resolveModules({
          'version': 1,
          'modules': ['invalid'],
        }, compiled),
        fallback,
      );
      expect(
        resolveModules({
          'version': 1,
          'modules': [
            {'id': 'example.apps', 'label': 'Apps', 'enabled': false},
          ],
        }, compiled),
        isEmpty,
      );
    },
  );

  test('auth callback is bound to the preview hostname and original flow', () {
    final callback = Uri.parse(
      'https://preview.example.test/auth/callback'
      '?native_state=original&gateway_code=one-time-code',
    );
    expect(profile.callbackCode(callback, 'original'), 'one-time-code');
    expect(
      () => profile.callbackCode(callback, 'different'),
      throwsFormatException,
    );
    expect(
      () => profile.callbackCode(
        callback.replace(host: 'another.example.test'),
        'original',
      ),
      throwsFormatException,
    );
    expect(
      () => profile.callbackCode(
        callback.replace(query: '${callback.query}&gateway_code=second'),
        'original',
      ),
      throwsFormatException,
    );
  });

  test(
    'image slots are pinned to Directus assets on the configured shell host',
    () {
      const file = '6c7a728e-6954-402e-b3e9-4dd876a4a27d';
      const host = 'preview.example.test';
      final images = resolveImages({
        'version': 1,
        'images': {
          'sign-in-logo': {'file_id': file, 'alt': 'Suncoast Systems'},
          'untrusted': {'file_id': 'https://other.example/logo.png', 'alt': ''},
        },
      }, host);
      expect(images.keys, ['sign-in-logo']);
      expect(
        images['sign-in-logo']?.url.toString(),
        'https://$host/assets/$file',
      );
      expect(resolveImages({'version': 2}, host), isEmpty);
    },
  );
}
