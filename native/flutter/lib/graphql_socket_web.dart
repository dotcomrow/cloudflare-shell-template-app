import 'package:web_socket_channel/html.dart';
import 'package:web_socket_channel/web_socket_channel.dart';

Future<WebSocketChannel> connectGraphqlSocket(
  Uri endpoint,
  Duration timeout,
) async {
  final socket = HtmlWebSocketChannel.connect(
    endpoint,
    protocols: ['graphql-transport-ws'],
  );
  try {
    await socket.ready.timeout(timeout);
    return socket;
  } catch (_) {
    await socket.sink.close();
    rethrow;
  }
}
