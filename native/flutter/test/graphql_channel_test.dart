import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:suncoast_flutter_shell/graphql_channel.dart';
import 'package:suncoast_module_contract/suncoast_module_contract.dart';

void main() {
  test(
    'parallel operations share one authenticated GraphQL websocket',
    () async {
      final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
      addTearDown(() => server.close(force: true));
      var connections = 0;
      server.listen((request) async {
        connections++;
        final socket = await WebSocketTransformer.upgrade(
          request,
          protocolSelector: (protocols) => protocols.single,
        );
        socket.listen((raw) {
          final message = jsonDecode(raw as String) as Map;
          switch (message['type']) {
            case 'connection_init':
              expect(
                message['payload']['headers']['Authorization'],
                'Bearer test',
              );
              socket.add(jsonEncode({'type': 'connection_ack'}));
            case 'subscribe':
              if (message['payload']['variables']['result'] == 'hold') return;
              socket.add(
                jsonEncode({
                  'type': 'next',
                  'id': message['id'],
                  'payload': {'data': message['payload']['variables']},
                }),
              );
              if (message['payload']['operationName'] == 'WatchOperation') {
                socket.add(
                  jsonEncode({
                    'type': 'next',
                    'id': message['id'],
                    'payload': {
                      'data': {'result': 'finished'},
                    },
                  }),
                );
              }
          }
        });
      });

      final channel = GraphqlChannel(
        Uri(scheme: 'ws', host: server.address.address, port: server.port),
        'test',
      );
      addTearDown(channel.close);
      final results = await Future.wait([
        channel.execute('query First { first }', {'result': 'first'}),
        channel.execute('query Second { second }', {'result': 'second'}),
      ]);
      expect(connections, 1);
      expect(results[0]['result'], 'first');
      expect(results[1]['result'], 'second');
      final progress = await channel
          .subscribe('subscription WatchOperation { result }', {
            'result': 'running',
          }, operationName: 'WatchOperation')
          .take(2)
          .toList();
      expect(progress.map((message) => message['result']), [
        'running',
        'finished',
      ]);
      final expires = channel.execute('query Slow { slow }', {
        'result': 'hold',
      }, operationTimeout: const Duration(milliseconds: 20));
      await expectLater(
        expires,
        throwsA(
          isA<GraphqlFailure>().having(
            (error) => error.kind,
            'kind',
            GraphqlError.timeout,
          ),
        ),
      );
      final next = await channel.execute('query Next { next }', {
        'result': 'next',
      });
      expect(next['result'], 'next');
      expect(connections, 1);
    },
  );
  test('never sends a credential to a redirected websocket', () async {
    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    addTearDown(() => server.close(force: true));
    var redirected = false;
    server.listen((request) async {
      if (request.uri.path == '/graphql') {
        await request.response.redirect(Uri(path: '/unexpected'));
      } else {
        redirected = true;
        await request.response.close();
      }
    });

    final channel = GraphqlChannel(
      Uri(
        scheme: 'ws',
        host: server.address.address,
        port: server.port,
        path: '/graphql',
      ),
      'test',
    );
    addTearDown(channel.close);
    await expectLater(
      channel.execute('query Test { test }', {}),
      throwsA(isA<GraphqlFailure>()),
    );
    expect(redirected, false);
  });
}
