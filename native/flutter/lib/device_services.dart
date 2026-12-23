import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:flutter/widgets.dart';

enum DevicePlatform { web, android, ios, macos, windows, linux, fuchsia }

enum DeviceActionStatus { completed, unavailable, failed }

typedef DeviceSnapshot = ({
  DevicePlatform platform,
  AppLifecycleState lifecycle,
  bool supportsSelectionFeedback,
});

typedef ClipboardText = ({DeviceActionStatus status, String? text});

/// Device capabilities available to a feature inside the shared Flutter shell.
abstract interface class DeviceServices {
  /// Subscribes the calling widget to changes in [snapshot].
  static DeviceServices of(BuildContext context) {
    final scope = context.dependOnInheritedWidgetOfExactType<_DeviceScope>();
    if (scope == null) {
      throw StateError('DeviceServices requires a SuncoastApp ancestor.');
    }
    return scope.notifier!;
  }

  DeviceSnapshot get snapshot;

  /// Copies text in response to an explicit user action.
  Future<DeviceActionStatus> copyText(String text);

  /// Reads text in response to an explicit paste action.
  /// A completed read with a null text value means there is no plain text.
  Future<ClipboardText> pasteText();

  /// Requests the OS selection feedback. The OS controls physical playback.
  Future<DeviceActionStatus> selectionFeedback();
}

class DeviceServicesHost extends StatefulWidget {
  const DeviceServicesHost({super.key, required this.child});

  final Widget child;

  @override
  State<DeviceServicesHost> createState() => _DeviceServicesHostState();
}

class _DeviceServicesHostState extends State<DeviceServicesHost> {
  late final _DeviceController _services;

  @override
  void initState() {
    super.initState();
    _services = _DeviceController();
  }

  @override
  void dispose() {
    _services.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) =>
      _DeviceScope(notifier: _services, child: widget.child);
}

class _DeviceScope extends InheritedNotifier<_DeviceController> {
  const _DeviceScope({required super.notifier, required super.child});
}

class _DeviceController extends ChangeNotifier implements DeviceServices {
  _DeviceController()
    : _platform = _currentPlatform(),
      _lifecycle =
          WidgetsBinding.instance.lifecycleState ?? AppLifecycleState.detached {
    _listener = AppLifecycleListener(onStateChange: _setLifecycle);
  }

  final DevicePlatform _platform;
  AppLifecycleState _lifecycle;
  late final AppLifecycleListener _listener;

  @override
  DeviceSnapshot get snapshot => (
    platform: _platform,
    lifecycle: _lifecycle,
    supportsSelectionFeedback: _supportsFeedback,
  );

  bool get _supportsFeedback =>
      _platform == DevicePlatform.android || _platform == DevicePlatform.ios;

  @override
  Future<DeviceActionStatus> copyText(String text) =>
      _foregroundAction(() => Clipboard.setData(ClipboardData(text: text)));

  @override
  Future<ClipboardText> pasteText() async {
    String? text;
    final status = await _foregroundAction(() async {
      final data = await Clipboard.getData(Clipboard.kTextPlain);
      text = data?.text;
    });
    return (status: status, text: text);
  }

  @override
  Future<DeviceActionStatus> selectionFeedback() async {
    if (!_supportsFeedback) return DeviceActionStatus.unavailable;
    return _foregroundAction(HapticFeedback.selectionClick);
  }

  Future<DeviceActionStatus> _foregroundAction(
    Future<void> Function() action,
  ) async {
    if (_lifecycle != AppLifecycleState.resumed) {
      return DeviceActionStatus.unavailable;
    }
    try {
      await action();
      return DeviceActionStatus.completed;
    } on MissingPluginException {
      return DeviceActionStatus.unavailable;
    } on PlatformException {
      return DeviceActionStatus.failed;
    }
  }

  void _setLifecycle(AppLifecycleState lifecycle) {
    if (_lifecycle == lifecycle) return;
    _lifecycle = lifecycle;
    notifyListeners();
  }

  @override
  void dispose() {
    _listener.dispose();
    _lifecycle = AppLifecycleState.detached;
    super.dispose();
  }
}

DevicePlatform _currentPlatform() {
  if (kIsWeb) return DevicePlatform.web;
  return switch (defaultTargetPlatform) {
    TargetPlatform.android => DevicePlatform.android,
    TargetPlatform.iOS => DevicePlatform.ios,
    TargetPlatform.macOS => DevicePlatform.macos,
    TargetPlatform.windows => DevicePlatform.windows,
    TargetPlatform.linux => DevicePlatform.linux,
    TargetPlatform.fuchsia => DevicePlatform.fuchsia,
  };
}
