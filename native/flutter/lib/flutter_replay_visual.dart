import 'dart:convert';
import 'dart:math' as math;
import 'dart:ui' as ui;

import 'package:flutter/rendering.dart';
import 'package:suncoast_ui/replay_mask.dart';

import 'flutter_replay_upload.dart';

const _maxFrameSide = 960.0;
const _maxFrameBytes = 192 * 1024;
const _sensitiveTextPadding = 8.0;

final _sensitiveText = RegExp(
  r'\b[\w.%+-]+@[\w.-]+\.[a-z]{2,}\b'
  r'|\b\d{3}-\d{2}-\d{4}\b'
  r'|\b(?:\d[ -]?){12,18}\d\b'
  r'|\b(?:eyJ[\w-]+\.[\w-]+\.[\w-]+|(?:gh[pousr]_|github_pat_|sk_live_|sk_test_|xox[baprs]-)[\w-]+)\b'
  r'|-----BEGIN [A-Z ]*PRIVATE KEY-----'
  r'''|[?&](?:access_token|refresh_token|token|password|secret|key|code)=[^&\s]+'''
  r'''|\b(?:access[_ -]?token|refresh[_ -]?token|api[_ -]?key|client[_ -]?secret|password)\s*["']?\s*[:=]\s*["']?\S{4,}'''
  r'|\b(?:bearer|basic)\s+[a-z0-9+/_.=-]{12,}',
  caseSensitive: false,
);

/// Produces an OpenObserve image wireframe with opaque masks drawn on device.
/// The original snapshot is never encoded or passed to the upload queue.
Future<ReplayFrame?> captureVisualReplay(
  RenderRepaintBoundary surface,
  int timestamp,
  List<Offset> markers,
) async {
  final viewport = Offset.zero & surface.size;
  if (!viewport.isFinite || viewport.isEmpty) return null;

  ui.Image? original;
  ui.Picture? picture;
  ui.Image? redacted;
  try {
    final masks = _privatePaintBounds(surface, viewport);
    if (masks == null) return null;

    // Snapshot the same painted layer the masks came from before yielding.
    final scale = math.min(2.0, _maxFrameSide / viewport.longestSide);
    original = surface.toImageSync(pixelRatio: scale);
    final recorder = ui.PictureRecorder();
    final canvas = Canvas(recorder);
    canvas.drawImage(original, Offset.zero, Paint());
    final paint = Paint()
      ..color = const Color(0xff273348)
      ..blendMode = BlendMode.src
      ..isAntiAlias = false;
    for (final bounds in masks) {
      canvas.drawRect(
        Rect.fromLTRB(
          (bounds.left * scale).floorToDouble(),
          (bounds.top * scale).floorToDouble(),
          (bounds.right * scale).ceilToDouble(),
          (bounds.bottom * scale).ceilToDouble(),
        ),
        paint,
      );
    }
    picture = recorder.endRecording();
    redacted = await picture.toImage(original.width, original.height);
    final png = await redacted.toByteData(format: ui.ImageByteFormat.png);
    if (png == null || png.lengthInBytes > _maxFrameBytes) return null;

    final visibleMarkers = markers.where(
      (point) =>
          viewport.contains(point) &&
          !masks.any((rect) => rect.contains(point)),
    );
    final wireframes = <Map<String, Object?>>[
      {
        'id': 1,
        'type': 'image',
        'x': 0,
        'y': 0,
        'width': redacted.width,
        'height': redacted.height,
        'base64': base64Encode(
          png.buffer.asUint8List(png.offsetInBytes, png.lengthInBytes),
        ),
      },
      for (final (index, point) in visibleMarkers.indexed)
        {
          'id': index + 2,
          'type': 'shape',
          'x': math.max(0, (point.dx * scale).round() - 8),
          'y': math.max(0, (point.dy * scale).round() - 8),
          'width': 16,
          'height': 16,
          'shapeStyle': {'backgroundColor': '#2b6df6', 'cornerRadius': 8},
        },
    ];
    return (
      timestamp: timestamp,
      width: redacted.width,
      height: redacted.height,
      wireframes: wireframes,
    );
  } catch (_) {
    // The caller falls back to the geometry-only snapshot if capture fails.
    return null;
  } finally {
    redacted?.dispose();
    picture?.dispose();
    original?.dispose();
  }
}

List<Rect>? _privatePaintBounds(RenderRepaintBoundary surface, Rect viewport) {
  final masks = <Rect>[];
  var visited = 0;
  var safe = true;

  void inspect(RenderObject node) {
    if (!safe) return;
    if (++visited > 6000 || !node.attached) {
      safe = false;
      return;
    }
    if (node is RenderOffstage && node.offstage ||
        node is RenderOpacity && node.opacity == 0) {
      return;
    }
    // A backdrop effect such as a text magnifier can paint an input's original
    // pixels in a second location. Use structural recording for these frames.
    final sensitiveEditable =
        node is RenderEditable &&
        (!node.readOnly ||
            node.obscureText ||
            _containsSensitiveText(node.text));
    if (node is RenderBackdropFilter ||
        sensitiveEditable && node.clipBehavior == Clip.none) {
      safe = false;
      return;
    }
    if (node is RenderReplayMask ||
        sensitiveEditable ||
        node is PlatformViewRenderBox ||
        node is RenderDarwinPlatformView ||
        node is TextureBox ||
        node is RenderParagraph && _containsSensitiveText(node.text)) {
      final bounds = MatrixUtils.transformRect(
        node.getTransformTo(surface),
        node.paintBounds,
      );
      if (!bounds.isFinite) {
        safe = false;
        return;
      }
      final mask = bounds.inflate(_sensitiveTextPadding).intersect(viewport);
      if (!mask.isEmpty) masks.add(mask);
      return;
    }
    // Render children matter even when their text is excluded from semantics.
    node.visitChildren((child) {
      if (node.paintsChild(child)) inspect(child);
    });
  }

  surface.visitChildren(inspect);
  return safe ? masks : null;
}

bool _containsSensitiveText(InlineSpan? text) => _sensitiveText.hasMatch(
  text?.toPlainText(includeSemanticsLabels: false) ?? '',
);
