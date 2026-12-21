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
  final _pending = <String, StreamController<Map<String, dynamic>>>{};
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
          final stream = _pending[id];
          if (stream == null) return;
          final payload = message['payload'];
          final data = payload is Map ? payload['data'] : null;
          if (data is Map<String, dynamic> && payload['errors'] == null) {
            stream.add(data);
          } else {
            _finish(
              id,
              _operationFailure(payload is Map ? payload['errors'] : null),
            );
            _send(socket, {'type': 'complete', 'id': id});
          }
        case 'error':
          _finish(id, _operationFailure(message['payload']));
        case 'complete':
          _finish(id);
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
    try {
      return await subscribe(
        document,
        variables,
        operationName: operationName,
      ).timeout(operationTimeout ?? _timeout).first;
    } on TimeoutException {
      throw const GraphqlFailure(GraphqlError.timeout);
    } on StateError {
      throw const GraphqlFailure();
    }
  }

  Stream<Map<String, dynamic>> subscribe(
    String document,
    Map<String, dynamic> variables, {
    String? operationName,
  }) {
    late final StreamController<Map<String, dynamic>> controller;
    WebSocketChannel? attached;
    String? id;
    var canceled = false;

    Future<void> start() async {
      try {
        if (_closed) throw const GraphqlFailure(GraphqlError.session);
        final socket =
            await (_connecting ??
                (_socket != null
                    ? Future.value(_socket!)
                    : (_connecting = _connect())));
        if (canceled) return;
        if (!identical(socket, _socket)) {
          throw const GraphqlFailure(GraphqlError.connection);
        }
        attached = socket;
        final operationId = (++_sequence).toString();
        id = operationId;
        _pending[operationId] = controller;
        _send(socket, {
          'id': operationId,
          'type': 'subscribe',
          'payload': {
            'query': document,
            'variables': variables,
            'operationName': ?operationName,
          },
        });
      } catch (error) {
        if (canceled || controller.isClosed) return;
        _pending.remove(id);
        controller.addError(
          error is GraphqlFailure
              ? error
              : const GraphqlFailure(GraphqlError.connection),
        );
        unawaited(controller.close());
      }
    }

    controller = StreamController<Map<String, dynamic>>(
      onListen: () => unawaited(start()),
      onCancel: () {
        canceled = true;
        final socket = attached;
        if (id != null &&
            _pending.remove(id) != null &&
            socket != null &&
            identical(socket, _socket)) {
          try {
            _send(socket, {'type': 'complete', 'id': id});
          } catch (_) {
            _disconnect(socket);
          }
        }
      },
    );
    return controller.stream;
  }

  void _finish(Object? id, [GraphqlFailure? failure]) {
    final stream = _pending.remove(id);
    if (stream == null) return;
    if (failure != null) stream.addError(failure);
    unawaited(stream.close());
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
    for (final id in _pending.keys.toList()) {
      _finish(id, failure);
    }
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
      if (code == 'access-denied' ||
          code == 'permission-error' ||
          (code == 'upstream_http_error' &&
              upstream is Map &&
              '${upstream['status'] ?? upstream['http_status_code']}' ==
                  '403')) {
        return const GraphqlFailure(GraphqlError.denied);
      }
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
