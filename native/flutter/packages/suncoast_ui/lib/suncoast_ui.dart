import 'dart:ui' show lerpDouble;

import 'package:material_ui/material_ui.dart';

/// Shared defaults. Apps can supply their own palette, type, and shape.
ThemeData suncoastTheme({
  required Brightness brightness,
  ColorScheme? colors,
  TextTheme? typography,
  double cardRadius = 12,
  SuncoastLayout layout = const SuncoastLayout(),
}) {
  final dark = brightness == Brightness.dark;
  final palette =
      colors ??
      ColorScheme.fromSeed(
        seedColor: const Color(0xff1f5de7),
        brightness: brightness,
        surface: dark ? const Color(0xff0f172a) : Colors.white,
        onSurface: dark ? const Color(0xffe2e8f0) : const Color(0xff0f172a),
        outlineVariant: dark
            ? const Color(0xff334155)
            : const Color(0xffd5dcef),
      );
  final base = ThemeData(colorScheme: palette);
  return base.copyWith(
    textTheme: typography,
    extensions: [layout],
    scaffoldBackgroundColor:
        colors?.surfaceContainerLowest ??
        (dark ? const Color(0xff070d18) : const Color(0xfff5f7fb)),
    cardTheme: CardThemeData(
      color: palette.surface,
      elevation: 0,
      shape: RoundedRectangleBorder(
        side: BorderSide(color: palette.outlineVariant),
        borderRadius: BorderRadius.circular(cardRadius),
      ),
    ),
  );
}

/// Page defaults. Feature teams can supply layouts designed for their app.
final class SuncoastLayout extends ThemeExtension<SuncoastLayout> {
  const SuncoastLayout({this.pagePadding = 16, this.contentWidth = 820});

  final double pagePadding;
  final double contentWidth;

  static SuncoastLayout of(BuildContext context) =>
      Theme.of(context).extension<SuncoastLayout>() ?? const SuncoastLayout();

  @override
  SuncoastLayout copyWith({double? pagePadding, double? contentWidth}) =>
      SuncoastLayout(
        pagePadding: pagePadding ?? this.pagePadding,
        contentWidth: contentWidth ?? this.contentWidth,
      );

  @override
  SuncoastLayout lerp(SuncoastLayout? other, double t) {
    if (other == null) return this;
    return SuncoastLayout(
      pagePadding: lerpDouble(pagePadding, other.pagePadding, t)!,
      contentWidth: lerpDouble(contentWidth, other.contentWidth, t)!,
    );
  }
}

enum SuncoastStatusTone { neutral, active, success, error }

class SuncoastStatus extends StatelessWidget {
  const SuncoastStatus(
    this.label, {
    super.key,
    this.tone = SuncoastStatusTone.neutral,
  });

  final String label;
  final SuncoastStatusTone tone;

  @override
  Widget build(BuildContext context) {
    final colors = Theme.of(context).colorScheme;
    final (background, foreground, icon) = switch (tone) {
      SuncoastStatusTone.active => (
        colors.primaryContainer,
        colors.onPrimaryContainer,
        Icons.schedule,
      ),
      SuncoastStatusTone.success => (
        colors.tertiaryContainer,
        colors.onTertiaryContainer,
        Icons.check_circle_outline,
      ),
      SuncoastStatusTone.error => (
        colors.errorContainer,
        colors.onErrorContainer,
        Icons.error_outline,
      ),
      SuncoastStatusTone.neutral => (
        colors.surfaceContainerHigh,
        colors.onSurfaceVariant,
        Icons.info_outline,
      ),
    };
    return Chip(
      backgroundColor: background,
      avatar: Icon(icon, size: 16, color: foreground),
      label: Text(label, style: TextStyle(color: foreground)),
    );
  }
}

Future<bool> confirmSuncoastAction(
  BuildContext context, {
  required String title,
  required String message,
  required String action,
}) async {
  return await showDialog<bool>(
        context: context,
        builder: (context) => AlertDialog(
          title: Text(title),
          content: Text(message),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(context, false),
              child: const Text('Back'),
            ),
            FilledButton(
              onPressed: () => Navigator.pop(context, true),
              child: Text(action),
            ),
          ],
        ),
      ) ??
      false;
}
