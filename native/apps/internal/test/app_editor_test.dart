import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:suncoast_flutter_shell/suncoast_flutter_shell.dart';
import 'package:suncoast_internal/compiled_modules.dart';
import 'package:suncoast_internal/main.dart';

const _id = 'b55d42ba-cc9d-4e50-b1d3-d52285c0665d';

class _EditorShell implements ShellServices {
  final apps = <String, Map<String, dynamic>>{
    _id: {
      'id': _id,
      'app_key': 'internal',
      'keycloak_realm': 'internal',
      'display_name': 'Internal',
      'domain': 'suncoast.systems',
      'deployment_status': 'deployed',
      'status': 'active',
      'deployment_strategy': 'terraform_cloud',
      'production_hostname': 'internal.suncoast.systems',
      'preview_hostname': 'internal-preview.suncoast.systems',
      'app_auth_slug_production': 'internal',
      'app_auth_slug_preview': 'internal-preview',
      'cms_app_id': 'internal-cms',
      'config_json': {'existing_setting': true},
    },
  };
  final organizations = <String, Map<String, dynamic>>{
    'test-organization': {
      'id': 'test-organization',
      'organization_key': 'org-test',
      'name': 'Test organization',
      'status': 'active',
      'default_domain': 'example.org',
      'default_keycloak_realm': 'external',
      'settings_json': {
        'appRepository': {
          'repository': 'https://github.com/example/shell',
          'ref': 'prod',
        },
        'terraform': {'project': 'Application builds'},
      },
    },
  };
  final organizationWrites = <Map<String, dynamic>>[];
  final writes = <Map<String, dynamic>>[];
  final deployments = <Map<String, dynamic>>[];
  bool operationRunning = false;
  bool useExistingCms = false;

  @override
  bool get supportsSignIn => true;

  @override
  Future<void> signIn() async {}

  @override
  void signOut() {}

  @override
  Stream<Map<String, dynamic>> subscribe(
    String document,
    Map<String, dynamic> variables, {
    String? operationName,
  }) async* {
    expect(operationName, 'StreamPlatformOperation');
    yield {
      'graphql_client_async_messages': [
        {
          'request_id': variables['operationId'],
          'status': 'succeeded',
          'response_payload': {'ok': true, 'operation_id': 'test-operation'},
        },
      ],
    };
  }

  @override
  Future<Map<String, dynamic>> execute(
    String document,
    Map<String, dynamic> variables, {
    String? operationName,
    Duration? operationTimeout,
  }) async {
    final input = variables['input'] as Map<String, dynamic>;
    if (operationName == 'SubmitPlatformOperation') {
      deployments.add(input['payload'] as Map<String, dynamic>);
      return {
        'publish_async_request': {'request_id': input['request_id']},
      };
    }
    expect(operationName, 'PlatformManagementAction');

    Object? response;
    if (document.contains('readitemsplatformorganizations')) {
      final id = input['query']['filter[id][_eq]'];
      response = organizations.values
          .where((record) => id == null || record['id'] == id)
          .toList();
    } else if (document.contains('createitemsplatformorganizations') ||
        document.contains('updatesingleitemsplatformorganizations')) {
      final body = input['body'] as Map<String, dynamic>;
      final id = (input['path']?['id'] ?? body['id']) as String;
      organizationWrites.add(body);
      response = organizations[id] = {...?organizations[id], ...body};
    } else if (document.contains('readitemscmsapps')) {
      expect(input['query']['filter[app_key][_eq]'], 'customer-portal');
      response = [
        if (useExistingCms)
          {'id': 'existing-cms-id', 'app_key': 'customer-portal'},
      ];
    } else if (document.contains('readitemsplatformappoperations')) {
      response = [
        if (operationRunning)
          {
            'id': 'test-operation',
            'app_id': _id,
            'operation_type': 'update',
            'status': 'running',
          },
      ];
    } else if (document.contains('readitemsplatformapps')) {
      final id = input['query']['filter[id][_eq]'];
      response = apps.values
          .where((record) => id == null || record['id'] == id)
          .toList();
    } else if (document.contains('createitemsplatformapps') ||
        document.contains('updatesingleitemsplatformapps')) {
      final body = input['body'] as Map<String, dynamic>;
      final id = (input['path']?['id'] ?? body['id']) as String;
      writes.add(body);
      final saved = {...?apps[id], ...body};
      apps[id] = saved;
      response = saved;
    } else {
      fail('Unexpected GraphQL action: $document');
    }
    return {
      'platformManagementAction': {'data': response},
    };
  }
}

Future<void> _open(
  WidgetTester tester,
  _EditorShell shell, {
  double width = 360,
}) async {
  await tester.binding.setSurfaceSize(Size(width, 790));
  addTearDown(() => tester.binding.setSurfaceSize(null));
  await tester.pumpWidget(
    SuncoastApp(
      profile: internalProfile,
      registeredModules: internalModules,
      shell: shell,
      initiallySignedIn: true,
    ),
  );
  await tester.pumpAndSettle();
}

Future<void> _tap(WidgetTester tester, Finder finder) async {
  await tester.ensureVisible(finder);
  await tester.tap(finder);
  await tester.pumpAndSettle();
}

Future<void> _openEdit(WidgetTester tester) async {
  await _tap(tester, find.text('Internal'));
  await _tap(tester, find.text('Edit app'));
}

void main() {
  testWidgets('creates and edits organization settings from phone layout', (
    tester,
  ) async {
    final shell = _EditorShell();
    await _open(tester, shell);
    await _tap(tester, find.byTooltip('Open navigation menu'));
    await _tap(tester, find.text('Organization'));
    await _tap(tester, find.text('Create organization'));
    await tester.enterText(
      find.byKey(const ValueKey('organization_key')),
      'example-team',
    );
    await tester.enterText(find.byKey(const ValueKey('name')), 'Example team');
    await tester.enterText(
      find.byKey(const ValueKey('default_domain')),
      'example.net',
    );
    await tester.enterText(
      find.byKey(const ValueKey('settings_json')),
      '{"terraform":{"project":"Examples"}}',
    );
    await _tap(
      tester,
      find.widgetWithText(FilledButton, 'Create organization'),
    );
    expect(shell.organizationWrites.single['settings_json'], {
      'terraform': {'project': 'Examples'},
    });
    await _tap(tester, find.text('Example team'));
    await tester.enterText(
      find.byKey(const ValueKey('name')),
      'Example team edited',
    );
    await _tap(tester, find.widgetWithText(FilledButton, 'Save changes'));
    expect(shell.organizationWrites.last, {'name': 'Example team edited'});
    expect(find.text('Example team edited'), findsOneWidget);
  });

  for (final existingCms in [false, true]) {
    testWidgets(
      'creates an app with ${existingCms ? 'an existing' : 'a new'} CMS record',
      (tester) async {
        final shell = _EditorShell()..useExistingCms = existingCms;
        await _open(tester, shell);
        await _tap(tester, find.text('Create app'));
        await tester.enterText(
          find.byKey(const ValueKey('app_key')),
          'customer-portal',
        );
        await tester.enterText(
          find.byKey(const ValueKey('display_name')),
          'Customer Portal',
        );
        await _tap(
          tester,
          find.widgetWithText(FilledButton, 'Create app').last,
        );
        final body = shell.writes.single;
        expect(body['display_name'], 'Customer Portal');
        expect(
          body['cms_app_id'],
          existingCms
              ? 'existing-cms-id'
              : {
                  'app_key': 'customer-portal',
                  'display_name': 'Customer Portal',
                  'status': 'active',
                },
        );
        expect(body['site_key'], 'external');
        expect(body['status'], 'draft');
        expect(body['deployment_status'], 'not_deployed');
        expect(body['production_hostname'], 'customer-portal.example.org');
        expect(body['preview_hostname'], 'customer-portal-preview.example.org');
        expect(body['terraform_project'], 'Application builds');
        expect(shell.deployments, isEmpty);
        expect(find.text('Customer Portal'), findsOneWidget);
        expect(tester.takeException(), isNull);
      },
    );
  }

  testWidgets('edit patches only changed fields and keeps app identity', (
    tester,
  ) async {
    final shell = _EditorShell();
    await _open(tester, shell, width: 1080);
    await _openEdit(tester);
    expect(
      tester.widget<TextField>(find.byKey(const ValueKey('app_key'))).readOnly,
      true,
    );
    await tester.enterText(
      find.byKey(const ValueKey('display_name')),
      'Internal Tools',
    );
    await _tap(tester, find.text('Save changes'));
    expect(shell.writes, [
      {'display_name': 'Internal Tools'},
    ]);
    expect(shell.apps[_id]!['cms_app_id'], 'internal-cms');
    expect(shell.apps[_id]!['config_json'], {'existing_setting': true});
    expect(shell.deployments, isEmpty);
    expect(find.text('Internal Tools'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('changing a deployed hostname requires confirming a deployment', (
    tester,
  ) async {
    final shell = _EditorShell();
    await _open(tester, shell);
    await _openEdit(tester);
    final hostname = find.byKey(const ValueKey('preview_hostname'));
    await tester.ensureVisible(hostname);
    await tester.enterText(hostname, 'operations-preview');
    await _tap(tester, find.text('Save changes'));
    expect(shell.writes, isEmpty);
    await _tap(tester, find.text('Save and update app'));
    expect(shell.writes.single, {
      'preview_hostname': 'operations-preview.suncoast.systems',
    });
    expect(shell.deployments.single['operation_type'], 'update');
    expect(tester.takeException(), isNull);
  });

  testWidgets(
    'blocks editing when a deployment starts while the form is open',
    (tester) async {
      final shell = _EditorShell();
      await _open(tester, shell);
      await _openEdit(tester);
      shell.operationRunning = true;
      await tester.enterText(
        find.byKey(const ValueKey('display_name')),
        'Internal Tools',
      );
      await _tap(tester, find.text('Save changes'));
      expect(shell.writes, isEmpty);
      expect(
        find.text(
          'Wait for the current deployment to finish before editing this app.',
        ),
        findsOneWidget,
      );
    },
  );
}
