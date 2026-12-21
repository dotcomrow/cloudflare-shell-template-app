import 'dart:async';
import 'dart:convert';

import 'package:suncoast_module_contract/suncoast_module_contract.dart';
import 'package:web_socket_channel/web_socket_channel.dart';

import 'graphql_socket_native.dart'
    if (dart.library.js_interop) 'graphql_socket_web.dart';

/// One connection per signed-in native shell, shared by all compiled modules.
final class GraphqlChannel {
  GraphqlChannel(this.endpoint, this._accessToken);

  final Uri endpoint;
  final String _accessToken;
  static const _timeout = Duration(seconds: 15);

  WebSocketChannel? _socket;
  Future<WebSocketChannel>? _connecting;
  Completer<WebSocketChannel>? _ack;
  final _pending = <String, Completer<Map<String, dynamic>>>{};
  var _sequence = 0;
  var _closed = false;

  Future<WebSocketChannel> _connect() async {
    WebSocketChannel? opened;
    try {
      final socket = await connectGraphqlSocket(endpoint, _timeout);
      opened = socket;
      if (_closed || socket.protocol != 'graphql-transport-ws') {
        throw const GraphqlFailure(GraphqlError.connection);
      }
      _socket = socket;
      final ack = Completer<WebSocketChannel>();
      _ack = ack;
      socket.stream.listen(
        (message) => _receive(socket, message),
        onDone: () => _disconnect(
          socket,
          failure: switch (socket.closeCode) {
            4401 || 4403 => const GraphqlFailure(GraphqlError.session),
            _ => const GraphqlFailure(GraphqlError.connection),
          },
        ),
        onError: (Object _) => _disconnect(socket),
      );
      _send(socket, {
        'type': 'connection_init',
        'payload': {
          'headers': {'Authorization': 'Bearer $_accessToken'},
        },
      });
      return await ack.future.timeout(_timeout);
    } catch (error) {
      if (opened != null) _disconnect(opened);
      if (error is GraphqlFailure) rethrow;
      throw const GraphqlFailure(GraphqlError.connection);
    } finally {
      _connecting = null;
    }
  }

  void _receive(WebSocketChannel socket, Object? raw) {
    if (!identical(socket, _socket)) return;
    try {
      if (raw is! String || raw.length > 1024 * 1024) {
        _disconnect(socket);
        return;
      }
      final message = jsonDecode(raw) as Map<String, dynamic>;
      final id = message['id'];
      switch (message['type']) {
        case 'connection_ack':
          final ack = _ack;
          _ack = null;
          ack?.complete(socket);
        case 'ping':
          _send(socket, {
            'type': 'pong',
            if (message.containsKey('payload')) 'payload': message['payload'],
          });
        case 'next':
          final result = _pending.remove(id);
          if (result == null) return;
          final payload = message['payload'];
          final data = payload is Map ? payload['data'] : null;
          if (data is Map<String, dynamic> && payload['errors'] == null) {
            result.complete(data);
          } else {
            result.completeError(
              _operationFailure(payload is Map ? payload['errors'] : null),
            );
          }
          _send(socket, {'type': 'complete', 'id': id});
        case 'error':
          _pending
              .remove(id)
              ?.completeError(_operationFailure(message['payload']));
        case 'complete':
          _pending.remove(id)?.completeError(const GraphqlFailure());
      }
    } catch (_) {
      _disconnect(socket);
    }
  }

  Future<Map<String, dynamic>> execute(
    String document,
    Map<String, dynamic> variables, {
    String? operationName,
    Duration? operationTimeout,
  }) async {
    if (_closed) throw const GraphqlFailure(GraphqlError.session);
    final socket =
        await (_connecting ??
            (_socket != null
                ? Future.value(_socket!)
                : (_connecting = _connect())));
    if (!identical(socket, _socket)) {
      throw const GraphqlFailure(GraphqlError.connection);
    }
    final id = (++_sequence).toString();
    final result = Completer<Map<String, dynamic>>();
    _pending[id] = result;
    try {
      _send(socket, {
        'id': id,
        'type': 'subscribe',
        'payload': {
          'query': document,
          'variables': variables,
          'operationName': ?operationName,
        },
      });
      return await result.future.timeout(operationTimeout ?? _timeout);
    } on TimeoutException {
      if (_pending.remove(id) != null && identical(_socket, socket)) {
        _send(socket, {'type': 'complete', 'id': id});
      }
      throw const GraphqlFailure(GraphqlError.timeout);
    } catch (error) {
      if (_pending.remove(id) != null && identical(_socket, socket)) {
        _disconnect(socket);
      }
      if (error is GraphqlFailure) rethrow;
      throw const GraphqlFailure(GraphqlError.connection);
    }
  }

  void _send(WebSocketChannel socket, Map<String, dynamic> data) =>
      socket.sink.add(jsonEncode(data));

  void _disconnect(
    WebSocketChannel socket, {
    GraphqlFailure failure = const GraphqlFailure(GraphqlError.connection),
  }) {
    unawaited(socket.sink.close().then<void>((_) {}, onError: (Object _) {}));
    if (!identical(socket, _socket)) return;
    _socket = null;
    final ack = _ack;
    _ack = null;
    ack?.completeError(failure);
    for (final operation in _pending.values) {
      operation.completeError(failure);
    }
    _pending.clear();
  }

  void close() {
    _closed = true;
    final socket = _socket;
    if (socket != null) {
      _disconnect(socket, failure: const GraphqlFailure(GraphqlError.session));
    }
  }
}

GraphqlFailure _operationFailure(Object? payload) {
  if (payload is List) {
    for (final error in payload.whereType<Map>()) {
      final extensions = error['extensions'];
      final code = extensions is Map ? extensions['code'] : null;
      final upstream = extensions is Map ? extensions['upstream'] : null;
      if (code == 'invalid-jwt' ||
          code == 'jwt-expired' ||
          (code == 'upstream_http_error' &&
              upstream is Map &&
              '${upstream['status'] ?? upstream['http_status_code']}' ==
                  '401')) {
        return const GraphqlFailure(GraphqlError.session);
      }
    }
  }
  return const GraphqlFailure();
}
