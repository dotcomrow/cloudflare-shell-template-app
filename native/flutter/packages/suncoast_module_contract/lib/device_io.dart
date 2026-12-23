import 'dart:typed_data';

enum DeviceNetworkState { unknown, disconnected, connected }

enum DeviceNetworkTransport {
  wifi,
  cellular,
  ethernet,
  bluetooth,
  vpn,
  satellite,
  other,
}

/// An OS-reported connection snapshot. Service requests can still fail while connected.
typedef DeviceNetworkSnapshot = ({
  DeviceNetworkState state,
  Set<DeviceNetworkTransport> transports,
});

abstract interface class DeviceNetworkSource {
  Future<DeviceNetworkSnapshot> current();
  Stream<DeviceNetworkSnapshot> get changes;
}

/// A read-only handle to a file the user selected in the platform picker.
abstract interface class DeviceFile {
  String get name;
  String? get mimeType;
  Future<int> length();
  Stream<Uint8List> openRead();
}

typedef DeviceFilePicker = Future<DeviceFile?> Function();

final class DeviceIntegrations {
  const DeviceIntegrations({this.network, this.pickFile});

  final DeviceNetworkSource? network;
  final DeviceFilePicker? pickFile;
}
