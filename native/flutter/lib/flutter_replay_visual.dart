import 'dart:convert';
import 'dart:math' as math;
import 'dart:ui' as ui;

import 'package:flutter/rendering.dart';
import 'package:flutter/widgets.dart';
import 'package:suncoast_ui/replay_mask.dart';

import 'flutter_replay_upload.dart';

const _maxFrameSide = 960.0;
const _maxFrameBytes = 192 * 1024;
const _sensitiveTextPadding = 8.0;

final _credentialText = RegExp(
  r'\b(?:eyJ[\w-]+\.[\w-]+\.[\w-]+|(?:gh[pousr]_|github_pat_|sk_live_|sk_test_|xox[baprs]-)[\w-]+)\b'
  r'|-----BEGIN [A-Z ]*PRIVATE KEY-----'
  r'|\b\d{3}-\d{2}-\d{4}\b'
  r'''|[?&](?:access_token|refresh_token|token|password|secret|key|code)=[^&\s]+'''
  r'''|\b(?:access[_ -]?token|refresh[_ -]?token|api[_ -]?key|client[_ -]?secret|password)\s*["']?\s*[:=]\s*["']?\S{4,}'''
  r'|\b(?:bearer|basic)\s+[a-z0-9+/_.=-]{12,}',
  caseSensitive: false,
);
final _cardCandidate = RegExp(r'\b\d(?:[ -]?\d){12,18}\b');
const _sensitiveAutofillHints = {
  AutofillHints.password,
  AutofillHints.newPassword,
  AutofillHints.oneTimeCode,
  AutofillHints.creditCardNumber,
  AutofillHints.creditCardSecurityCode,
  AutofillHints.creditCardExpirationDate,
  AutofillHints.creditCardExpirationDay,
  AutofillHints.creditCardExpirationMonth,
  AutofillHints.creditCardExpirationYear,
  AutofillHints.creditCardName,
  AutofillHints.creditCardFamilyName,
  AutofillHints.creditCardGivenName,
  AutofillHints.creditCardMiddleName,
};

/// Produces an OpenObserve image wireframe with opaque masks drawn on device.
/// The original snapshot is never encoded or passed to the upload queue.
Future<ReplayFrame?> captureVisualReplay(
  BuildContext surfaceContext,
  int timestamp,
  List<Offset> markers,
) async {
  final surface = surfaceContext.findRenderObject();
  if (surface is! RenderRepaintBoundary || !surface.hasSize) return null;
  final viewport = Offset.zero & surface.size;
  if (!viewport.isFinite || viewport.isEmpty) return null;

  ui.Image? original;
  ui.Picture? picture;
  ui.Image? redacted;
  ui.Image? resized;
  try {
    final masks = _privatePaintBounds(
      surface,
      viewport,
      _hintedFields(surfaceContext),
    );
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
    var png = await redacted.toByteData(format: ui.ImageByteFormat.png);
    if (png == null) return null;
    if (png.lengthInBytes > _maxFrameBytes) {
      final factor = (math.sqrt(_maxFrameBytes / png.lengthInBytes) * 0.9)
          .clamp(0.4, 0.85);
      resized = await _shrinkRedactedFrame(redacted, factor);
      png = await resized.toByteData(format: ui.ImageByteFormat.png);
      if (png == null || png.lengthInBytes > _maxFrameBytes) return null;
    }
    final output = resized ?? redacted;
    final xScale = output.width / viewport.width;
    final yScale = output.height / viewport.height;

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
        'width': output.width,
        'height': output.height,
        'base64': base64Encode(
          png.buffer.asUint8List(png.offsetInBytes, png.lengthInBytes),
        ),
      },
      for (final (index, point) in visibleMarkers.indexed)
        {
          'id': index + 2,
          'type': 'shape',
          'x': math.max(0, (point.dx * xScale).round() - 8),
          'y': math.max(0, (point.dy * yScale).round() - 8),
          'width': 16,
          'height': 16,
          'shapeStyle': {'backgroundColor': '#2b6df6', 'cornerRadius': 8},
        },
    ];
    return (
      timestamp: timestamp,
      width: output.width,
      height: output.height,
      wireframes: wireframes,
    );
  } catch (_) {
    // The caller falls back to the geometry-only snapshot if capture fails.
    return null;
  } finally {
    resized?.dispose();
    redacted?.dispose();
    picture?.dispose();
    original?.dispose();
  }
}

Future<ui.Image> _shrinkRedactedFrame(ui.Image image, double factor) async {
  final width = math.max(1, (image.width * factor).floor());
  final height = math.max(1, (image.height * factor).floor());
  final recorder = ui.PictureRecorder();
  Canvas(recorder).drawImageRect(
    image,
    Rect.fromLTWH(0, 0, image.width.toDouble(), image.height.toDouble()),
    Rect.fromLTWH(0, 0, width.toDouble(), height.toDouble()),
    Paint()..filterQuality = FilterQuality.low,
  );
  final picture = recorder.endRecording();
  try {
    return await picture.toImage(width, height);
  } finally {
    picture.dispose();
  }
}

Set<RenderEditable> _hintedFields(BuildContext root) {
  final fields = <RenderEditable>{};
  void inspect(Element element) {
    if (element case StatefulElement(state: final EditableTextState state)) {
      final hints = state.widget.autofillHints;
      if (hints != null && hints.any(_sensitiveAutofillHints.contains)) {
        fields.add(state.renderEditable);
      }
    }
    element.visitChildren(inspect);
  }

  root.visitChildElements(inspect);
  return fields;
}

List<Rect>? _privatePaintBounds(
  RenderRepaintBoundary surface,
  Rect viewport,
  Set<RenderEditable> hintedFields,
) {
  final masks = <Rect>[];
  var visited = 0;
  var safe = true;
  var hasBackdrop = false;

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
    // A text magnifier can paint private pixels in a second location.
    if (node is RenderBackdropFilter) hasBackdrop = true;
    final sensitiveEditable =
        node is RenderEditable &&
        (node.obscureText ||
            hintedFields.contains(node) ||
            _containsSensitiveText(node.text));
    if (sensitiveEditable && node.clipBehavior == Clip.none) {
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
  return safe && (!hasBackdrop || masks.isEmpty) ? masks : null;
}

bool _containsSensitiveText(InlineSpan? span) {
  final text = span?.toPlainText(includeSemanticsLabels: false) ?? '';
  if (_credentialText.hasMatch(text)) return true;
  return _cardCandidate.allMatches(text).any((match) {
    final digits = match[0]!.replaceAll(RegExp('[ -]'), '').codeUnits;
    var sum = 0;
    var doubleDigit = false;
    for (final code in digits.reversed) {
      final digit = code - 48;
      final weighted = doubleDigit ? digit * 2 : digit;
      sum += weighted > 9 ? weighted - 9 : weighted;
      doubleDigit = !doubleDigit;
    }
    return sum % 10 == 0;
  });
}
