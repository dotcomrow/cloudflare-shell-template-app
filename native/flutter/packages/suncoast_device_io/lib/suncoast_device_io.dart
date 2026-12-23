import 'dart:math';
import 'dart:typed_data';

import 'package:connectivity_plus/connectivity_plus.dart';
import 'package:file_selector/file_selector.dart';
import 'package:flutter/foundation.dart'
    show TargetPlatform, defaultTargetPlatform, kIsWeb;
import 'package:suncoast_module_contract/device_io.dart';

/// Enables network status and the platform's user-facing file picker.
DeviceIntegrations platformDeviceIntegrations() {
  if (!kIsWeb && defaultTargetPlatform == TargetPlatform.fuchsia) {
    return const DeviceIntegrations();
  }
  return DeviceIntegrations(
    network: _ConnectivitySource(),
    pickFile: _pickFile,
  );
}

class _ConnectivitySource implements DeviceNetworkSource {
  late final Connectivity _connectivity = Connectivity();

  @override
  Future<DeviceNetworkSnapshot> current() async =>
      _convertConnectivity(await _connectivity.checkConnectivity());

  @override
  Stream<DeviceNetworkSnapshot> get changes =>
      _connectivity.onConnectivityChanged.map(_convertConnectivity);
}

DeviceNetworkSnapshot _convertConnectivity(List<ConnectivityResult> results) {
  final transports = results
      .map(_transport)
      .whereType<DeviceNetworkTransport>()
      .toSet();
  return (
    state: transports.isNotEmpty
        ? DeviceNetworkState.connected
        : results.isEmpty
        ? DeviceNetworkState.unknown
        : DeviceNetworkState.disconnected,
    transports: transports,
  );
}

DeviceNetworkTransport? _transport(ConnectivityResult result) =>
    switch (result) {
      ConnectivityResult.wifi => DeviceNetworkTransport.wifi,
      ConnectivityResult.mobile => DeviceNetworkTransport.cellular,
      ConnectivityResult.ethernet => DeviceNetworkTransport.ethernet,
      ConnectivityResult.bluetooth => DeviceNetworkTransport.bluetooth,
      ConnectivityResult.vpn => DeviceNetworkTransport.vpn,
      ConnectivityResult.satellite => DeviceNetworkTransport.satellite,
      ConnectivityResult.other => DeviceNetworkTransport.other,
      ConnectivityResult.none => null,
    };

Future<DeviceFile?> _pickFile() async {
  final file = await openFile();
  return file == null ? null : _SelectedFile(file);
}

class _SelectedFile implements DeviceFile {
  _SelectedFile(this._file);

  final XFile _file;

  @override
  String get name => _file.name;

  @override
  String? get mimeType => _file.mimeType;

  @override
  Future<int> length() => _file.length();

  @override
  Stream<Uint8List> openRead() =>
      kIsWeb ? _readBrowserFile() : _file.openRead();

  Stream<Uint8List> _readBrowserFile() async* {
    // The browser's XFile.openRead buffers the requested range.
    const chunkSize = 256 * 1024;
    final size = await length();
    for (var start = 0; start < size; start += chunkSize) {
      yield* _file.openRead(start, min(start + chunkSize, size));
    }
  }
}
