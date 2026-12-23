import 'package:flutter/rendering.dart';
import 'package:material_ui/material_ui.dart';

/// Excludes a field or region from visual session replay without hiding it
/// from the person using the app.
class SuncoastReplayMask extends SingleChildRenderObjectWidget {
  const SuncoastReplayMask({super.key, required Widget super.child});

  @override
  RenderReplayMask createRenderObject(BuildContext context) =>
      RenderReplayMask();
}

/// Clips sensitive paint to the same bounds the recorder will redact.
class RenderReplayMask extends RenderClipRect {}
