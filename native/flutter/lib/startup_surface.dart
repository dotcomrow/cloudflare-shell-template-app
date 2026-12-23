import 'package:material_ui/material_ui.dart';

/// Keeps the startup surface in place until configuration and sign-in settle.
class ShellStartupSurface<T> extends StatefulWidget {
  const ShellStartupSurface({
    super.key,
    required this.preparation,
    required this.displayName,
    required this.image,
    required this.buildHome,
    required this.onRevealed,
  });

  final Future<T> preparation;
  final String displayName;
  final Future<ImageProvider>? image;
  final Widget Function(T? result) buildHome;
  final void Function(T? result) onRevealed;

  @override
  State<ShellStartupSurface<T>> createState() => _ShellStartupSurfaceState<T>();
}

class _ShellStartupSurfaceState<T> extends State<ShellStartupSurface<T>> {
  var _revealed = false;

  @override
  Widget build(BuildContext context) {
    return FutureBuilder<T>(
      future: widget.preparation,
      builder: (context, snapshot) {
        final ready = snapshot.connectionState == ConnectionState.done;
        if (ready && !_revealed) {
          _revealed = true;
          WidgetsBinding.instance.addPostFrameCallback((_) {
            if (mounted) widget.onRevealed(snapshot.data);
          });
        }
        final child = ready
            ? KeyedSubtree(
                key: const ValueKey('app-ready'),
                child: widget.buildHome(snapshot.data),
              )
            : _StartupImage(
                displayName: widget.displayName,
                image: widget.image,
              );
        return AnimatedSwitcher(
          duration: MediaQuery.disableAnimationsOf(context)
              ? Duration.zero
              : const Duration(milliseconds: 320),
          layoutBuilder: (current, previous) => Stack(
            fit: StackFit.expand,
            children: [
              for (final outgoing in previous)
                ExcludeSemantics(child: IgnorePointer(child: outgoing)),
              ?current,
            ],
          ),
          child: child,
        );
      },
    );
  }
}

class _StartupImage extends StatelessWidget {
  const _StartupImage({required this.displayName, required this.image});

  final String displayName;
  final Future<ImageProvider>? image;

  @override
  Widget build(BuildContext context) {
    final title = Center(
      child: Padding(
        padding: const EdgeInsets.all(24),
        child: Text(
          displayName,
          textAlign: TextAlign.center,
          style: Theme.of(context).textTheme.headlineSmall,
        ),
      ),
    );
    return Semantics(
      container: true,
      label: 'Starting application',
      liveRegion: true,
      excludeSemantics: true,
      child: ColoredBox(
        color: Theme.of(context).scaffoldBackgroundColor,
        child: FutureBuilder<ImageProvider>(
          future: image,
          builder: (_, snapshot) {
            final provider = snapshot.data;
            if (provider == null) return title;
            return Image(
              image: provider,
              fit: BoxFit.contain,
              excludeFromSemantics: true,
              frameBuilder: (_, child, frame, _) =>
                  frame == null ? title : child,
              errorBuilder: (_, _, _) => title,
            );
          },
        ),
      ),
    );
  }
}
