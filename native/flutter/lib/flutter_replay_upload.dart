import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:http/http.dart' as http;

import 'replay_encoding_unsupported.dart'
    if (dart.library.io) 'replay_encoding_native.dart';

typedef ReplayFrame = ({
  int timestamp,
  int width,
  int height,
  List<Map<String, Object?>> wireframes,
});
typedef ReplayContext = ({String sessionId, String viewId});

Future<http.MultipartRequest> buildReplayUpload({
  required Uri endpoint,
  required String applicationId,
  required String source,
  required ReplayContext context,
  required int segmentIndex,
  required List<ReplayFrame> frames,
}) async {
  final records = <Map<String, Object?>>[];
  var width = 0;
  var height = 0;
  for (final frame in frames) {
    if (width != frame.width || height != frame.height) {
      width = frame.width;
      height = frame.height;
      // OpenObserve's wireframe viewport record.
      records.add({
        'type': 4,
        'timestamp': frame.timestamp,
        'data': {'width': width, 'height': height},
      });
    }
    // Each frame is a full snapshot, so scrubbing needs no previous image.
    records.add({
      'type': 10,
      'timestamp': frame.timestamp,
      'data': {'wireframes': frame.wireframes},
    });
  }
  final start = frames.first.timestamp;
  final end = frames.last.timestamp;
  final raw = Uint8List.fromList(
    utf8.encode(jsonEncode({'start': start, 'end': end, 'records': records})),
  );
  final segment = await compute(compressReplay, raw);
  return http.MultipartRequest('POST', endpoint)
    ..followRedirects = false
    ..fields['event'] = jsonEncode({
      'application': {'id': applicationId},
      'session': {'id': context.sessionId},
      'view': {'id': context.viewId},
      'source': source,
      'start': start,
      'end': end,
      'records_count': records.length,
      'raw_segment_size': raw.length,
      'compressed_segment_size': segment.length,
      'has_full_snapshot': true,
      'index_in_view': segmentIndex,
      'creation_reason': 'periodic',
    })
    ..files.add(
      http.MultipartFile.fromBytes('segment', segment, filename: 'segment'),
    );
}

/// When the request is aborted or times out, keep replay best effort and in memory.
Future<bool> sendReplayUpload(http.MultipartRequest request) async {
  final client = http.Client();
  try {
    final reply = await client
        .send(request)
        .timeout(const Duration(seconds: 5));
    await reply.stream.drain<void>().timeout(const Duration(seconds: 5));
    return reply.statusCode == 202;
  } finally {
    client.close();
  }
}
