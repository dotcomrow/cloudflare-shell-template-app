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
}
