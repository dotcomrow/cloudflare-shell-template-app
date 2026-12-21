import 'package:flutter_test/flutter_test.dart';
import 'package:preview/module_config.dart';
import 'package:preview/native_profile.dart';
import 'package:preview/native_shell.dart';

void main() {
  test(
    'version 1 clients ignore new modules and keep compatible configuration',
    () {
      expect(
        resolveModules({
          'version': 1,
          'modules': [
            {'id': 'internal.future', 'label': 'Future feature'},
            {
              'id': 'internal.apps',
              'label': 'Applications',
              'futureField': true,
            },
            {'id': 'internal.apps', 'label': 'Duplicate'},
          ],
        }),
        [(id: ModuleId.apps, label: 'Applications')],
      );
      expect(resolveModules({'version': 2, 'modules': []}), defaultModules);
      expect(
        resolveModules({
          'version': 1,
          'modules': ['invalid'],
        }),
        defaultModules,
      );
    },
  );

  test('auth callback is bound to the preview hostname and original flow', () {
    final callback = Uri.parse(
      'https://internal-preview.suncoast.systems/auth/callback'
      '?native_state=original&gateway_code=one-time-code',
    );
    expect(NativeProfile.callbackCode(callback, 'original'), 'one-time-code');
    expect(
      () => NativeProfile.callbackCode(callback, 'different'),
      throwsFormatException,
    );
    expect(
      () => NativeProfile.callbackCode(
        callback.replace(host: 'internal.suncoast.systems'),
        'original',
      ),
      throwsFormatException,
    );
    expect(
      () => NativeProfile.callbackCode(
        callback.replace(query: '${callback.query}&gateway_code=second'),
        'original',
      ),
      throwsFormatException,
    );
  });

  test('Apps retains compatibility with the Directus action envelope', () {
    final apps = AppRecord.parseList({
      'body': '{"data":[{"app_key":"internal","display_name":"Internal"}]}',
    });
    expect(apps.single.name, 'Internal');
    expect(apps.single.status, 'Unknown');
    expect(
      () => AppRecord.parseList({'error': 'request failed'}),
      throwsException,
    );
  });
  test(
    'image slots are pinned to Directus assets on the configured shell host',
    () {
      const file = '6c7a728e-6954-402e-b3e9-4dd876a4a27d';
      const host = 'internal-preview.suncoast.systems';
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
