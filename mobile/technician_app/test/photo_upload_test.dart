import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:technician_app/core/api/api_client.dart';
import 'package:technician_app/core/media/photos.dart';

class _PhotoAdapter implements HttpClientAdapter {
  String url = '/uploads/tickets/photo.png';

  @override
  Future<ResponseBody> fetch(RequestOptions options, Stream<Uint8List>? body, Future<void>? cancel) async {
    expect(options.method, 'POST');
    expect(options.uri.path, '/api/technician/upload');
    final form = options.data as FormData;
    expect(Map.fromEntries(form.fields), {'type': 'ticket'});
    final entry = form.files.single;
    expect(entry.key, 'file');
    expect(entry.value.filename, 'report.png');
    expect(entry.value.contentType?.mimeType, 'image/png');
    await body!.drain<void>();
    return ResponseBody.fromString(jsonEncode({'success': true, 'url': url}), 200,
        headers: {Headers.contentTypeHeader: [Headers.jsonContentType]});
  }

  @override
  void close({bool force = false}) {}
}

void main() {
  test('ticket upload preserves PNG metadata and rejects an empty result URL', () async {
    final dir = await Directory.systemTemp.createTemp('technician-photo-');
    addTearDown(() async {
      await dir.delete(recursive: true);
    });
    final photo = File('${dir.path}/report.png');
    await photo.writeAsBytes(base64Decode(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII='));
    final adapter = _PhotoAdapter();
    ApiClient.instance.initForTest(adapter);
    expect(await uploadPhoto(photo.path, 'ticket'), adapter.url);
    adapter.url = ' ';
    await expectLater(uploadPhoto(photo.path, 'ticket'), throwsA(isA<ApiException>()));
  });
}
