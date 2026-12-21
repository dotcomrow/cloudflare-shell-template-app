import 'dart:convert';

import 'package:http/http.dart' as http;

/// Bounded requests to the configured shell or authentication gateway.
Future<Object?> readShellJson(
  Uri endpoint, {
  Map<String, dynamic>? body,
  Duration timeout = const Duration(seconds: 15),
}) async {
  final client = http.Client();
  try {
    return await _read(client, endpoint, body).timeout(timeout);
  } finally {
    client.close();
  }
}

Future<Object?> _read(
  http.Client client,
  Uri endpoint,
  Map<String, dynamic>? body,
) async {
  final request = http.Request(body == null ? 'GET' : 'POST', endpoint)
    ..followRedirects = false;
  if (body != null) {
    request.headers['Content-Type'] = 'application/json';
    request.body = jsonEncode(body);
  }
  final response = await client.send(request);
  if (response.statusCode != 200) {
    throw const FormatException('Request failed.');
  }
  final bytes = <int>[];
  await for (final chunk in response.stream) {
    if (bytes.length + chunk.length > 128 * 1024) {
      throw const FormatException('Response exceeds the size limit.');
    }
    bytes.addAll(chunk);
  }
  return jsonDecode(utf8.decode(bytes));
}
