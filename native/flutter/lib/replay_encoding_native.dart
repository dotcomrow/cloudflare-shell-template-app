import 'dart:io';
import 'dart:typed_data';

Uint8List compressReplay(Uint8List bytes) =>
    Uint8List.fromList(zlib.encode(bytes));
