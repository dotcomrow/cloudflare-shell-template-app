import 'dart:async';
import 'dart:collection';
import 'dart:math' as math;

import 'package:flutter/rendering.dart';
import 'package:material_ui/material_ui.dart';

import 'flutter_replay_upload.dart';
import 'flutter_replay_visual.dart';
import 'flutter_rum.dart';

/// Records the foreground Flutter view across the shell's Navigator and its overlays.
class FlutterReplayRecorder extends StatefulWidget {
  const FlutterReplayRecorder({
    super.key,
    required this.rum,
    this.visualReplayReviewed = false,
    required this.child,
  });

  final FlutterRum? rum;
  final bool visualReplayReviewed;
  final Widget child;

  @override
  State<FlutterReplayRecorder> createState() => _FlutterReplayRecorderState();
}

typedef _ReplayBatch = ({
  ReplayContext context,
  int index,
  List<ReplayFrame> frames,
});

class _FlutterReplayRecorderState extends State<FlutterReplayRecorder> {
  static const _interval = Duration(seconds: 1);
  static const _framesPerSegment = 10;
  static const _maxQueuedSegments = 2;
  static const _maxInteractionMarkers = 32;

  final _surface = GlobalKey();
  final _captureBoundary = GlobalKey();
  final _frames = <ReplayFrame>[];
  final _markers = <Offset>[];
  final _queuedSegments = Queue<_ReplayBatch>();
  late final AppLifecycleListener _lifecycle;
  Timer? _timer;
  ReplayContext? _context;
  int _segmentIndex = 0;
  bool _scheduled = false;
  bool _uploading = false;
  bool _capturing = false;
  int _configurationGeneration = 0;
  final _clock = Stopwatch()..start();
  final _epoch = DateTime.now().millisecondsSinceEpoch;

  bool get _foreground =>
      WidgetsBinding.instance.lifecycleState == AppLifecycleState.resumed;

  @override
  void initState() {
    super.initState();
    _lifecycle = AppLifecycleListener(onStateChange: (_) => _syncCapture());
    _syncCapture();
  }

  @override
  void didUpdateWidget(covariant FlutterReplayRecorder oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.rum == widget.rum &&
        oldWidget.visualReplayReviewed == widget.visualReplayReviewed) {
      return;
    }
    _configurationGeneration++;
    _frames.clear();
    _markers.clear();
    _queuedSegments.clear();
    _context = null;
    _timer?.cancel();
    _timer = null;
    _syncCapture();
  }

  void _syncCapture() {
    if (widget.rum?.replayEnabled == true && _foreground) {
      _timer ??= Timer.periodic(_interval, (_) => _scheduleCapture());
      _scheduleCapture();
      return;
    }
    _configurationGeneration++;
    _timer?.cancel();
    _timer = null;
    _markers.clear();
    _queueFrames();
  }

  void _scheduleCapture() {
    if (_scheduled || _capturing) return;
    _scheduled = true;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      _scheduled = false;
      if (mounted && _foreground) unawaited(_capture());
    });
    WidgetsBinding.instance.ensureVisualUpdate();
  }

  void _interaction(PointerEvent event) {
    if (_timer != null && _markers.length < _maxInteractionMarkers) {
      _markers.add(event.localPosition);
    }
  }

  bool get _visualReplay =>
      widget.visualReplayReviewed && widget.rum?.visualReplayConfigured == true;

  Future<void> _capture() async {
    final rum = widget.rum;
    final surface = _surface.currentContext?.findRenderObject();
    if (rum?.replayEnabled != true ||
        surface is! RenderBox ||
        !surface.hasSize) {
      return;
    }

    final context = rum!.replayContext;
    if (_context != context) {
      _queueFrames();
      _context = context;
      _segmentIndex = 0;
    }

    final timestamp = _epoch + _clock.elapsedMilliseconds;
    final markers = List<Offset>.of(_markers);
    _markers.clear();
    ReplayFrame? frame;
    final boundary = _captureBoundary.currentContext?.findRenderObject();
    if (_visualReplay &&
        boundary is RenderRepaintBoundary &&
        boundary.hasSize) {
      final generation = _configurationGeneration;
      _capturing = true;
      try {
        frame = await captureVisualReplay(boundary, timestamp, markers);
      } finally {
        _capturing = false;
      }
      if (!mounted ||
          !_foreground ||
          !surface.attached ||
          generation != _configurationGeneration ||
          context != rum.replayContext) {
        return;
      }
    }
    frame ??= _snapshot(surface, timestamp, markers);
    if (frame == null) return;
    _frames.add(frame);
    if (_frames.length >= _framesPerSegment) _queueFrames();
  }

  void _queueFrames() {
    final context = _context;
    if (context != null &&
        context.sessionId == widget.rum?.sessionId &&
        _frames.isNotEmpty &&
        _queuedSegments.length < _maxQueuedSegments) {
      _queuedSegments.add((
        context: context,
        index: _segmentIndex++,
        frames: List.of(_frames),
      ));
      unawaited(_sendQueued());
    }
    _frames.clear();
  }

  Future<void> _sendQueued() async {
    if (_uploading) return;
    _uploading = true;
    try {
      while (mounted && _queuedSegments.isNotEmpty) {
        final batch = _queuedSegments.removeFirst();
        await widget.rum?.sendReplay(batch.context, batch.index, batch.frames);
      }
    } finally {
      _uploading = false;
    }
  }

  @override
  void dispose() {
    _timer?.cancel();
    _lifecycle.dispose();
    _queuedSegments.clear();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => Listener(
    key: _surface,
    behavior: HitTestBehavior.translucent,
    onPointerDown: _interaction,
    onPointerUp: _interaction,
    onPointerMove: _interaction,
    onPointerSignal: _interaction,
    onPointerPanZoomStart: _interaction,
    onPointerPanZoomUpdate: _interaction,
    onPointerPanZoomEnd: _interaction,
    child: widget.visualReplayReviewed
        ? RepaintBoundary(key: _captureBoundary, child: widget.child)
        : widget.child,
  );
}

ReplayFrame? _snapshot(RenderBox surface, int timestamp, List<Offset> markers) {
  final viewport = Offset.zero & surface.size;
  if (viewport.isEmpty || !viewport.isFinite) return null;
  final scale = math.min(1.0, 960 / viewport.longestSide);
  final wireframes = <Map<String, Object?>>[];

  // Read geometry only. Never read pixels, text, semantics labels, or input
  // values, even when a module adds new widgets or a new route.
  void addShape(Rect bounds, String color, {int cornerRadius = 3}) {
    final rect = bounds.intersect(viewport);
    if (!rect.isFinite || rect.isEmpty) return;
    wireframes.add({
      'id': wireframes.length + 1,
      'type': 'shape',
      'x': (rect.left * scale).round(),
      'y': (rect.top * scale).round(),
      'width': math.max(1, (rect.width * scale).round()),
      'height': math.max(1, (rect.height * scale).round()),
      'shapeStyle': {'backgroundColor': color, 'cornerRadius': cornerRadius},
    });
  }

  addShape(viewport, '#f8fafc', cornerRadius: 0);
  var visited = 0;
  void visit(RenderObject node, Rect clip) {
    if (++visited > 3500 ||
        wireframes.length >= 350 ||
        !node.attached ||
        (node is RenderOffstage && node.offstage) ||
        (node is RenderOpacity && node.opacity == 0)) {
      return;
    }

    final transform = node.getTransformTo(surface);
    if (node is RenderBox && node.hasSize) {
      final rect = MatrixUtils.transformRect(
        transform,
        Offset.zero & node.size,
      );
      if (node is RenderParagraph) {
        final bar = Rect.fromLTWH(
          rect.left,
          rect.top + math.min(4, rect.height / 4),
          math.min(rect.width, 56),
          math.min(rect.height, 8),
        );
        addShape(bar.intersect(clip), '#65748b');
      } else if (node is RenderEditable || node is RenderImage) {
        addShape(rect.intersect(clip), '#a1aebf');
      } else if (node is RenderPhysicalModel ||
          node is RenderPhysicalShape ||
          node is RenderDecoratedBox ||
          node is RenderCustomPaint) {
        addShape(rect.intersect(clip), '#e0e7ef');
      }
    }

    node.visitChildrenForSemantics((child) {
      final childClip = node.describeApproximatePaintClip(child);
      final visible = childClip == null
          ? clip
          : clip.intersect(MatrixUtils.transformRect(transform, childClip));
      if (visible.isFinite && !visible.isEmpty) visit(child, visible);
    });
  }

  surface.visitChildren((child) => visit(child, viewport));
  for (final point in markers) {
    // Round coordinates to a coarse grid. The recorder never handles key values.
    const grid = 12;
    final position = Offset(
      (point.dx / grid).round() * grid.toDouble(),
      (point.dy / grid).round() * grid.toDouble(),
    );
    addShape(
      Rect.fromCircle(center: position, radius: 8),
      '#2b6df6',
      cornerRadius: 8,
    );
  }

  return (
    timestamp: timestamp,
    width: math.max(1, (viewport.width * scale).round()),
    height: math.max(1, (viewport.height * scale).round()),
    wireframes: wireframes,
  );
}
