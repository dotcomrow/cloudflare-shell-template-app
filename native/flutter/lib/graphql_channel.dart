import 'dart:async';
import 'dart:convert';

import 'package:suncoast_module_contract/suncoast_module_contract.dart';
import 'package:web_socket_channel/web_socket_channel.dart';

import 'graphql_socket_native.dart'
    if (dart.library.js_interop) 'graphql_socket_web.dart';

/// One connection per signed-in native shell, shared by all compiled modules.
final class GraphqlChannel {
  GraphqlChannel(
    this.endpoint,
    this._accessToken, {
    this.rumSessionId,
    this.onTrace,
    this.heartbeatInterval = const Duration(seconds: 25),
    this.heartbeatTimeout = const Duration(seconds: 10),
    this.reconnectDelay = const Duration(milliseconds: 500),
  });

  final Uri endpoint;
  final String _accessToken;
  final String? Function()? rumSessionId;
  final void Function(Duration, Object)? onTrace;
  static final _sessionIdPattern = RegExp(
    r'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$',
    caseSensitive: false,
  );
  static const _timeout = Duration(seconds: 15);
  final Duration heartbeatInterval;
  final Duration heartbeatTimeout;
  final Duration reconnectDelay;
  final _clock = Stopwatch()..start();

  WebSocketChannel? _socket;
  Future<WebSocketChannel>? _connecting;
  Completer<WebSocketChannel>? _ack;
  Timer? _heartbeat;
  final _pending = <String, StreamController<Map<String, dynamic>>>{};
  final _traceStarts = <String, Duration>{};
  var _sequence = 0;
  var _backoffStep = 0;
  var _retryAt = Duration.zero;
  var _closed = false;
  var _sessionRejected = false;

  Future<WebSocketChannel> _connect() async {
    WebSocketChannel? opened;
    try {
      final delay = _retryAt - _clock.elapsed;
      if (delay > Duration.zero) await Future<void>.delayed(delay);
      if (_closed || _sessionRejected) {
        throw const GraphqlFailure(GraphqlError.session);
      }
      final socket = await connectGraphqlSocket(endpoint, _timeout);
      opened = socket;
      if (_closed) throw const GraphqlFailure(GraphqlError.session);
      _socket = socket;
      if (socket.protocol != 'graphql-transport-ws') {
        throw const GraphqlFailure(GraphqlError.connection);
      }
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
      final sessionId = rumSessionId?.call();
      _send(socket, {
        'type': 'connection_init',
        'payload': {
          'headers': {
            'Authorization': 'Bearer $_accessToken',
            if (sessionId != null &&
                sessionId.length == 36 &&
                _sessionIdPattern.hasMatch(sessionId))
              'baggage': 'suncoast.rum_session_id=${sessionId.toLowerCase()}',
          },
        },
      });
      return await ack.future.timeout(_timeout);
    } catch (error) {
      if (opened != null) {
        _disconnect(opened);
      } else if (!_closed && !_sessionRejected) {
        _scheduleRetry();
      }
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
      if (_ack == null) _scheduleHeartbeat(socket);
      switch (message['type']) {
        case 'connection_ack':
          final ack = _ack;
          if (ack != null) {
            _ack = null;
            _backoffStep = 0;
            _scheduleHeartbeat(socket);
            ack.complete(socket);
          }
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
          final started = _traceStarts.remove(id);
          final extensions = payload is Map ? payload['extensions'] : null;
          final receipt = data is Map ? data['publish_async_request'] : null;
          final hasReceipt =
              receipt is Map &&
              receipt['status'] == 'accepted' &&
              receipt['trace_id'] is String;
          final trace = extensions is Map ? extensions['suncoast_trace'] : null;
          if (started != null && trace != null && !hasReceipt) {
            onTrace?.call(_clock.elapsed - started, trace);
          }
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

  void _scheduleHeartbeat(WebSocketChannel socket) {
    _heartbeat?.cancel();
    _heartbeat = Timer(heartbeatInterval, () {
      try {
        _send(socket, {'type': 'ping'});
        _heartbeat = Timer(heartbeatTimeout, () => _disconnect(socket));
      } catch (_) {
        _disconnect(socket);
      }
    });
  }

  void _scheduleRetry() {
    _retryAt = _clock.elapsed + reconnectDelay * (1 << _backoffStep);
    if (_backoffStep < 4) _backoffStep++;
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
        if (_closed || _sessionRejected) {
          throw const GraphqlFailure(GraphqlError.session);
        }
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
        if (onTrace != null) _traceStarts[operationId] = _clock.elapsed;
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
        _traceStarts.remove(id);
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
        _traceStarts.remove(id);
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
    _traceStarts.remove(id);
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
    _heartbeat?.cancel();
    _heartbeat = null;
    if (failure.kind == GraphqlError.session) {
      _sessionRejected = true;
    } else {
      _scheduleRetry();
    }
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
