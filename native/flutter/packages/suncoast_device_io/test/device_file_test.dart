import 'dart:typed_data';

import 'package:file_selector_platform_interface/file_selector_platform_interface.dart';
import 'package:flutter/foundation.dart' show kIsWeb;
import 'package:flutter_test/flutter_test.dart';
import 'package:suncoast_device_io/suncoast_device_io.dart';

class _FilePicker extends FileSelectorPlatform {
  _FilePicker(this.file);

  final XFile? file;

  @override
  Future<XFile?> openFile({
    List<XTypeGroup>? acceptedTypeGroups,
    String? initialDirectory,
    String? confirmButtonText,
  }) async => file;
}

void main() {
  test('reads the selected file and bounds browser reads', () async {
    final bytes = Uint8List(650000);
    for (var index = 0; index < bytes.length; index++) {
      bytes[index] = index % 251;
    }
    final picker = FileSelectorPlatform.instance;
    addTearDown(() => FileSelectorPlatform.instance = picker);
    FileSelectorPlatform.instance = _FilePicker(
      XFile.fromData(
        bytes,
        path: 'selected.txt',
        name: 'selected.txt',
        mimeType: 'text/plain',
      ),
    );

    final file = (await platformDeviceIntegrations().pickFile!())!;
    expect(file.name, 'selected.txt');
    expect(file.mimeType, 'text/plain');
    expect(await file.length(), bytes.length);

    final chunks = await file.openRead().toList();
    if (kIsWeb) {
      expect(chunks.map((chunk) => chunk.length), [262144, 262144, 125712]);
    }
    expect(chunks.expand((chunk) => chunk), orderedEquals(bytes));
  });

  test('returns no file when the picker is canceled', () async {
    final picker = FileSelectorPlatform.instance;
    addTearDown(() => FileSelectorPlatform.instance = picker);
    FileSelectorPlatform.instance = _FilePicker(null);

    expect(await platformDeviceIntegrations().pickFile!(), isNull);
  });
}
