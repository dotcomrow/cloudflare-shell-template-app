import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:suncoast_flutter_shell/graphql_channel.dart';
import 'package:suncoast_module_contract/suncoast_module_contract.dart';

void main() {
  test(
    'reconnects after a missing heartbeat without replaying writes',
    () async {
      final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
      addTearDown(() => server.close(force: true));
      var connections = 0;
      var pings = 0;
      var writes = 0;
      final wrote = Completer<void>();
      server.listen((request) async {
        final connection = ++connections;
        final socket = await WebSocketTransformer.upgrade(
          request,
          protocolSelector: (protocols) => protocols.single,
        );
        socket.listen((raw) {
          final message = jsonDecode(raw as String) as Map;
          switch (message['type']) {
            case 'connection_init':
              socket.add(jsonEncode({'type': 'connection_ack'}));
            case 'ping':
              pings++;
              if (connection > 1) socket.add(jsonEncode({'type': 'pong'}));
            case 'subscribe':
              if (message['payload']['query'].toString().startsWith(
                'mutation',
              )) {
                writes++;
                if (!wrote.isCompleted) wrote.complete();
                return;
              }
              socket.add(
                jsonEncode({
                  'type': 'next',
                  'id': message['id'],
                  'payload': {
                    'data': {'connection': connection},
                  },
                }),
              );
          }
        });
      });
      final channel = GraphqlChannel(
        Uri(scheme: 'ws', host: server.address.address, port: server.port),
        'test',
        heartbeatInterval: const Duration(milliseconds: 70),
        heartbeatTimeout: const Duration(milliseconds: 70),
        reconnectDelay: const Duration(milliseconds: 15),
      );
      addTearDown(channel.close);

      final interruptedWrite = channel.execute('mutation Save { save }', {});
      final expectDisconnect = expectLater(
        interruptedWrite,
        throwsA(
          isA<GraphqlFailure>().having(
            (error) => error.kind,
            'kind',
            GraphqlError.connection,
          ),
        ),
      );
      await wrote.future;
      await expectDisconnect;
      expect(pings, greaterThanOrEqualTo(1));
      final outcomes = await Future.wait([
        channel.execute('query First { first }', {}),
        channel.execute('query Second { second }', {}),
      ]);
      expect(outcomes.every((outcome) => outcome['connection'] == 2), isTrue);
      expect(connections, 2);
      expect(writes, 1);
    },
  );

  test(
    'parallel operations share one authenticated GraphQL websocket',
    () async {
      final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
      addTearDown(() => server.close(force: true));
      var connections = 0;
      final traces = <Object>[];
      const correlation = {'trace_id': '1234567890abcdef1234567890abcdef'};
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
              expect(
                message['payload']['headers']['baggage'],
                'suncoast.rum_session_id=55883388-b582-4800-8448-dead08001111',
              );
              socket.add(jsonEncode({'type': 'connection_ack'}));
            case 'subscribe':
              if (message['payload']['variables']['result'] == 'hold') return;
              socket.add(
                jsonEncode({
                  'type': 'next',
                  'id': message['id'],
                  'payload': {
                    'data': message['payload']['variables'],
                    'extensions': {'suncoast_trace': correlation},
                  },
                }),
              );
              if (message['payload']['operationName'] == 'WatchOperation') {
                socket.add(
                  jsonEncode({
                    'type': 'next',
                    'id': message['id'],
                    'payload': {
                      'data': {'result': 'finished'},
                      'extensions': {'suncoast_trace': correlation},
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
        rumSessionId: () => '55883388-b582-4800-8448-dead08001111',
        onTrace: (_, trace) => traces.add(trace),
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
      expect(traces, [correlation, correlation, correlation]);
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

  test(
    'a rejected credential does not reconnect with the same token',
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
        socket.listen((_) => unawaited(socket.close(4401)));
      });
      final channel = GraphqlChannel(
        Uri(scheme: 'ws', host: server.address.address, port: server.port),
        'test',
      );
      addTearDown(channel.close);
      final sessionError = throwsA(
        isA<GraphqlFailure>().having(
          (error) => error.kind,
          'kind',
          GraphqlError.session,
        ),
      );
      await expectLater(
        channel.execute('query Test { test }', {}),
        sessionError,
      );
      await expectLater(
        channel.execute('query Test { test }', {}),
        sessionError,
      );
      expect(connections, 1);
    },
  );
}
