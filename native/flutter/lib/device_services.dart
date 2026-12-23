import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:flutter/widgets.dart';
import 'package:suncoast_module_contract/device_io.dart';

enum DevicePlatform { web, android, ios, macos, windows, linux, fuchsia }

enum DeviceActionStatus { completed, unavailable, failed }

typedef DeviceSnapshot = ({
  DevicePlatform platform,
  AppLifecycleState lifecycle,
  bool supportsSelectionFeedback,
});

typedef ClipboardText = ({DeviceActionStatus status, String? text});

enum DeviceFileStatus { selected, canceled, unavailable, failed }

typedef DeviceFileSelection = ({DeviceFileStatus status, DeviceFile? file});

const DeviceNetworkSnapshot _unknownNetwork = (
  state: DeviceNetworkState.unknown,
  transports: {},
);

/// Device capabilities available to a feature inside the shared Flutter shell.
abstract interface class DeviceServices {
  /// Subscribes the calling widget to lifecycle and network changes.
  static DeviceServices of(BuildContext context) {
    final scope = context.dependOnInheritedWidgetOfExactType<_DeviceScope>();
    if (scope == null) {
      throw StateError('DeviceServices requires a SuncoastApp ancestor.');
    }
    return scope.notifier!;
  }

  DeviceSnapshot get snapshot;

  /// The latest operating-system connection information.
  DeviceNetworkSnapshot get network;

  bool get supportsFileSelection;

  /// Opens the operating-system picker from a foreground user action.
  Future<DeviceFileSelection> selectFile();

  /// Copies text in response to an explicit user action.
  Future<DeviceActionStatus> copyText(String text);

  /// Reads text in response to an explicit paste action.
  /// A completed read with a null text value means there is no plain text.
  Future<ClipboardText> pasteText();

  /// Requests the OS selection feedback. The OS controls physical playback.
  Future<DeviceActionStatus> selectionFeedback();
}

class DeviceServicesHost extends StatefulWidget {
  const DeviceServicesHost({
    super.key,
    required this.child,
    required this.integrations,
  });

  final Widget child;
  final DeviceIntegrations integrations;

  @override
  State<DeviceServicesHost> createState() => _DeviceServicesHostState();
}

class _DeviceServicesHostState extends State<DeviceServicesHost> {
  late final _DeviceController _services;

  @override
  void initState() {
    super.initState();
    _services = _DeviceController(widget.integrations);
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
  _DeviceController(this._integrations)
    : _platform = _currentPlatform(),
      _lifecycle =
          WidgetsBinding.instance.lifecycleState ?? AppLifecycleState.detached {
    _listener = AppLifecycleListener(onStateChange: _setLifecycle);
    final source = _integrations.network;
    if (source != null) {
      _networkSubscription = source.changes.listen(
        _acceptNetworkChange,
        onError: (Object _) => _acceptNetworkChange(_unknownNetwork),
      );
      if (_lifecycle == AppLifecycleState.resumed) {
        unawaited(_refreshNetwork());
      }
    }
  }

  final DevicePlatform _platform;
  final DeviceIntegrations _integrations;
  StreamSubscription<DeviceNetworkSnapshot>? _networkSubscription;
  DeviceNetworkSnapshot _network = _unknownNetwork;
  int _networkRevision = 0;
  bool _choosingFile = false;
  bool _closed = false;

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
  DeviceNetworkSnapshot get network => _network;

  @override
  bool get supportsFileSelection => _integrations.pickFile != null;

  @override
  Future<DeviceFileSelection> selectFile() async {
    final pick = _integrations.pickFile;
    if (pick == null ||
        _lifecycle != AppLifecycleState.resumed ||
        _choosingFile) {
      return (status: DeviceFileStatus.unavailable, file: null);
    }
    _choosingFile = true;
    DeviceFile? file;
    try {
      file = await pick();
    } on MissingPluginException {
      return (status: DeviceFileStatus.unavailable, file: null);
    } on PlatformException {
      return (status: DeviceFileStatus.failed, file: null);
    } finally {
      _choosingFile = false;
    }
    if (_closed) return (status: DeviceFileStatus.unavailable, file: null);
    return (
      status: file == null
          ? DeviceFileStatus.canceled
          : DeviceFileStatus.selected,
      file: file,
    );
  }

  void _acceptNetworkChange(DeviceNetworkSnapshot next) {
    if (_closed) return;
    _networkRevision++;
    _setNetwork(next);
  }

  void _setNetwork(DeviceNetworkSnapshot next) {
    if (_network.state == next.state &&
        setEquals(_network.transports, next.transports)) {
      return;
    }
    _network = (
      state: next.state,
      transports: Set.unmodifiable(next.transports),
    );
    notifyListeners();
  }

  Future<void> _refreshNetwork() async {
    final source = _integrations.network;
    if (source == null) return;
    final revision = ++_networkRevision;
    DeviceNetworkSnapshot next;
    try {
      next = await source.current();
    } on Exception {
      next = _unknownNetwork;
    }
    if (!_closed && revision == _networkRevision) _setNetwork(next);
  }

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
    if (lifecycle == AppLifecycleState.resumed) {
      unawaited(_refreshNetwork());
    }
  }

  @override
  void dispose() {
    _closed = true;
    _listener.dispose();
    unawaited(_networkSubscription?.cancel());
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
