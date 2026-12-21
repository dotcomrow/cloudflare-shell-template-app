import 'dart:io';

import 'package:web_socket_channel/io.dart';
import 'package:web_socket_channel/web_socket_channel.dart';

Future<WebSocketChannel> connectGraphqlSocket(
  Uri endpoint,
  Duration timeout,
) async {
  final client = _DirectHandshakeClient(timeout);
  try {
    final socket = await WebSocket.connect(
      endpoint.toString(),
      protocols: ['graphql-transport-ws'],
      customClient: client,
      maxPayloadLength: 1024 * 1024,
    ).timeout(timeout);
    socket.pingInterval = const Duration(seconds: 25);
    final channel = IOWebSocketChannel(socket);
    await channel.ready;
    return channel;
  } finally {
    client.close(force: true);
  }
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
