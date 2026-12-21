import 'dart:async';
import 'dart:convert';
import 'dart:io';

/// One connection per signed-in native shell, shared by all compiled modules.
final class GraphqlChannel {
  GraphqlChannel(this.endpoint, this._accessToken);

  final Uri endpoint;
  final String _accessToken;
  static const _timeout = Duration(seconds: 15);

  WebSocket? _socket;
  Future<WebSocket>? _connecting;
  Completer<WebSocket>? _ack;
  final _pending = <String, Completer<Map<String, dynamic>>>{};
  var _sequence = 0;
  var _closed = false;

  Future<WebSocket> _connect() async {
    final client = _DirectHandshakeClient(_timeout);
    WebSocket? opened;
    try {
      final socket = await WebSocket.connect(
        endpoint.toString(),
        protocols: ['graphql-transport-ws'],
        customClient: client,
        maxPayloadLength: 1024 * 1024,
      ).timeout(_timeout);
      opened = socket;
      if (_closed || socket.protocol != 'graphql-transport-ws') {
        throw const GraphqlFailure();
      }
      _socket = socket;
      final ack = Completer<WebSocket>();
      _ack = ack;
      socket.listen(
        (message) => _receive(socket, message),
        onDone: () => _disconnect(socket),
        onError: (Object _) => _disconnect(socket),
      );
      socket.pingInterval = const Duration(seconds: 25);
      _send(socket, {
        'type': 'connection_init',
        'payload': {
          'headers': {'Authorization': 'Bearer $_accessToken'},
        },
      });
      return await ack.future.timeout(_timeout);
    } catch (_) {
      if (opened != null) _disconnect(opened);
      throw const GraphqlFailure();
    } finally {
      client.close(force: true);
      _connecting = null;
    }
  }

  void _receive(WebSocket socket, Object? raw) {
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
            result.completeError(const GraphqlFailure());
          }
          _send(socket, {'type': 'complete', 'id': id});
        case 'error':
        case 'complete':
          _pending.remove(id)?.completeError(const GraphqlFailure());
      }
    } catch (_) {
      _disconnect(socket);
    }
  }

  Future<Map<String, dynamic>> execute(
    String document,
    Map<String, dynamic> variables,
  ) async {
    if (_closed) throw const GraphqlFailure();
    final socket =
        await (_connecting ??
            (_socket != null
                ? Future.value(_socket!)
                : (_connecting = _connect())));
    if (_closed || !identical(socket, _socket)) throw const GraphqlFailure();
    final id = (++_sequence).toString();
    final result = Completer<Map<String, dynamic>>();
    _pending[id] = result;
    try {
      _send(socket, {
        'id': id,
        'type': 'subscribe',
        'payload': {'query': document, 'variables': variables},
      });
      return await result.future.timeout(_timeout);
    } catch (_) {
      if (_pending.remove(id) != null && identical(_socket, socket)) {
        _disconnect(socket);
      }
      throw const GraphqlFailure();
    }
  }

  void _send(WebSocket socket, Map<String, dynamic> data) =>
      socket.add(jsonEncode(data));

  void _disconnect(WebSocket socket) {
    unawaited(socket.close().then<void>((_) {}, onError: (Object _) {}));
    if (!identical(socket, _socket)) return;
    _socket = null;
    final ack = _ack;
    _ack = null;
    ack?.completeError(const GraphqlFailure());
    for (final operation in _pending.values) {
      operation.completeError(const GraphqlFailure());
    }
    _pending.clear();
  }

  void close() {
    _closed = true;
    final socket = _socket;
    if (socket != null) _disconnect(socket);
  }
}

final class GraphqlFailure implements Exception {
  const GraphqlFailure();
}

/// Keep the authentication handshake pinned to the configured endpoint.
final class _DirectHandshakeClient implements HttpClient {
  _DirectHandshakeClient(Duration timeout)
    : _client = (HttpClient()..connectionTimeout = timeout);

  final HttpClient _client;

  @override
  Future<HttpClientRequest> openUrl(String method, Uri url) async {
    return (await _client.openUrl(method, url))..followRedirects = false;
  }

  @override
  void close({bool force = false}) => _client.close(force: force);

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}
