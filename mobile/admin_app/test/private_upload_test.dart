import 'dart:async';
import 'dart:typed_data';

import 'package:admin_app/core/api/api_client.dart';
import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:salfanet_shared_ui/salfanet_shared_ui.dart' show PrivateUploadSession;

class _UploadAdapter implements HttpClientAdapter {
  final requests = <RequestOptions>[];
  final started = Completer<void>();
  Completer<void>? pending;
  int status = 200;
  String type = 'image/jpeg';

  @override
  Future<ResponseBody> fetch(RequestOptions options, Stream<Uint8List>? requestStream, Future<void>? cancelFuture) async {
    requests.add(options);
    if (!started.isCompleted) started.complete();
    await pending?.future;
    return ResponseBody.fromBytes([1, 2, 3], status, headers: {
      'content-type': [type],
    });
  }

  @override
  void close({bool force = false}) {}
}

void main() {
  const path = '/uploads/pppoe-customers/id-cards/photo.jpg';
  late _UploadAdapter adapter;
  late PrivateUploadSession session;

  setUp(() {
    adapter = _UploadAdapter();
    final dio = Dio(BaseOptions(baseUrl: 'https://isp.test'));
    dio.httpClientAdapter = adapter;
    dio.interceptors.add(InterceptorsWrapper(onRequest: (options, handler) {
      options.headers['Cookie'] = 'session=fixture';
      handler.next(options);
    }));
    session = PrivateUploadSession(() => dio);
  });

  for (final status in [200, 401]) {
    test('late HTTP $status cannot update the next account or sign it out', () async {
      final api = ApiClient.instance;
      api.initForTest(adapter);
      var signOuts = 0;
      api.onUnauthorized = () => signOuts++;
      addTearDown(() { api.onUnauthorized = null; });
      final delay = Completer<void>();
      adapter.pending = delay;
      adapter.status = status;
      final rejected = expectLater(api.get('/api/invoices'), throwsA(isA<ApiException>()));
      await adapter.started.future;
      api.uploads.invalidate();
      delay.complete();
      await rejected;
      expect(signOuts, 0);
      adapter.status = 401;
      await expectLater(api.get('/api/invoices'), throwsA(isA<ApiException>()));
      expect(signOuts, 1);
    });
  }

  test('private uploads use the same API session with no redirects or URL credentials', () async {
    expect(await session.read(path), orderedEquals([1, 2, 3]));
    final request = adapter.requests.single;
    expect(request.uri.toString(), 'https://isp.test/api$path');
    expect(request.followRedirects, isFalse);
    expect(request.headers['Cookie'], 'session=fixture');
  });

  test('foreign, malformed and non-upload destinations never reach Dio', () async {
    for (final value in ['https://other.test$path', '//other.test$path', '$path?key=1', '/api/users', '/uploads/tickets/../photo.jpg']) {
      expect(await session.read(value), isNull);
    }
    expect(adapter.requests, isEmpty);
  });

  test('different login rejects a response that arrived after the switch', () async {
    final delay = Completer<void>();
    adapter.pending = delay;
    final read = session.read(path);
    await adapter.started.future;
    session.invalidate();
    delay.complete();
    expect(await read, isNull);
  });

  test('denials and non-image replies are not shown or cached', () async {
    adapter.status = 403;
    expect(await session.read(path), isNull);
    adapter.status = 200;
    adapter.type = 'text/html';
    expect(await session.read(path), isNull);
    adapter.type = 'application/pdf';
    expect(await session.read('/uploads/tickets/proof.pdf', pdf: true), isNotNull);
    expect(adapter.requests.length, 3);
  });
}
