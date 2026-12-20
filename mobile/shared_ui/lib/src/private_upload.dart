import 'dart:convert';
import 'dart:typed_data';

import 'package:dio/dio.dart';
import 'package:flutter/material.dart';

/// All portals use their own authenticated client, including cookie jars on
/// admin/technician/collector. Never send a credential to a supplied origin.
class PrivateUploadSession extends ChangeNotifier {
  PrivateUploadSession(this._client);
  final Dio Function() _client;
  int _generation = 0;
  int get generation => _generation;

  // Dio copies BaseOptions.extra when the request is constructed, before
  // asynchronous interceptors can read a token or update a cookie jar.
  static const _stamp = 'hadramoutSession';
  Dio? _bound;

  void bind() {
    final client = _client();
    if (identical(_bound, client)) return;
    _bound = client;
    client.options.extra[_stamp] = generation;
    Interceptor guard() => InterceptorsWrapper(
      onRequest: (options, handler) {
        if (options.extra[_stamp] != generation) {
          handler.reject(DioException(requestOptions: options, type: DioExceptionType.cancel));
          return;
        }
        handler.next(options);
      },
      onResponse: (response, handler) {
        final options = response.requestOptions;
        if (options.extra[_stamp] != generation) {
          handler.reject(DioException(requestOptions: options, type: DioExceptionType.cancel));
          return;
        }
        handler.next(response);
      },
      onError: (error, handler) {
        if (error.requestOptions.extra[_stamp] != generation) {
          handler.reject(DioException(requestOptions: error.requestOptions, type: DioExceptionType.cancel));
          return;
        }
        handler.next(error);
      },
    );
    client.interceptors.insert(0, guard());
    client.interceptors.add(guard());
  }

  void invalidate() {
    _generation++;
    _bound?.options.extra[_stamp] = generation;
    notifyListeners();
  }

  static final _path = RegExp(
    r'^/(?:api/)?uploads/(?:logos|banners|pppoe-customers/(?:id-cards|installations)|registrations|tickets|topup-proofs|payment-proofs|payments)/[a-zA-Z0-9][a-zA-Z0-9_.-]{0,180}\.(?:jpe?g|png|gif|webp|pdf)$',
    caseSensitive: false,
  );

  static String? pathFor(String source) {
    if (!_path.hasMatch(source)) return null;
    return source.startsWith('/api/') ? source : '/api$source';
  }

  Future<Uint8List?> read(String source, {bool pdf = false}) async {
    final current = generation;
    try {
      if (!pdf && RegExp(r'^data:image/(?:jpeg|jpg|png|gif|webp);base64,').hasMatch(source)) {
        return base64Decode(source.split(',').last);
      }
      final path = pathFor(source);
      if (path == null || path.toLowerCase().endsWith('.pdf') != pdf) return null;
      final res = await _client().get<List<int>>(
        path,
        options: Options(responseType: ResponseType.bytes, followRedirects: false),
      );
      final data = res.data;
      if (current != generation || res.statusCode != 200 || data == null || data.isEmpty) return null;
      final type = res.headers.value('content-type')?.split(';').first.trim().toLowerCase();
      if (pdf ? type != 'application/pdf' : !const {'image/jpeg', 'image/png', 'image/webp', 'image/gif'}.contains(type)) return null;
      return data is Uint8List ? data : Uint8List.fromList(data);
    } catch (_) {
      // A transport exception can contain a sensitive file path.
      return null;
    }
  }
}

typedef PrivatePdfBuilder = Widget Function(Uint8List bytes);

/// The caller reopens through a new viewer to recheck access for a full-size
/// view. A late response from a previous login never reaches the next user.
class PrivateUploadView extends StatefulWidget {
  const PrivateUploadView({
    super.key, required this.session, required this.source, this.fit = BoxFit.contain,
    this.width, this.height, this.localPreview, this.pdfBuilder,
  });
  final PrivateUploadSession session;
  final String source;
  final BoxFit fit;
  final double? width;
  final double? height;
  final Uint8List? localPreview;
  final PrivatePdfBuilder? pdfBuilder;

  @override
  State<PrivateUploadView> createState() => _PrivateUploadViewState();
}

class _PrivateUploadViewState extends State<PrivateUploadView> {
  int _request = 0;
  bool _loading = true;
  Uint8List? _bytes;

  @override
  void initState() {
    super.initState();
    widget.session.addListener(_clear);
    _load();
  }

  @override
  void didUpdateWidget(PrivateUploadView oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.session != widget.session) {
      oldWidget.session.removeListener(_clear);
      widget.session.addListener(_clear);
    }
    if (oldWidget.source != widget.source || oldWidget.localPreview != widget.localPreview ||
        oldWidget.session != widget.session) {
      _load();
    }
  }

  void _dropImage() {
    final bytes = _bytes;
    if (bytes != null) MemoryImage(bytes).evict();
    _bytes = null;
  }

  void _clear() {
    _request++;
    _dropImage();
    setState(() => _loading = false);
  }

  Future<void> _load() async {
    final request = ++_request;
    _dropImage();
    _loading = true;
    final bytes = widget.localPreview ?? await widget.session.read(widget.source, pdf: widget.pdfBuilder != null);
    if (mounted && request == _request) {
      setState(() {
        _bytes = bytes;
        _loading = false;
      });
    }
  }

  @override
  void dispose() {
    widget.session.removeListener(_clear);
    _dropImage();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final bytes = _bytes;
    const error = Center(child: Icon(Icons.broken_image_outlined, semanticLabel: 'تعذّر عرض المرفق'));
    return SizedBox(
      width: widget.width,
      height: widget.height,
      child: _loading
          ? const Center(child: CircularProgressIndicator())
          : bytes == null
              ? error
              : widget.pdfBuilder?.call(bytes) ?? Image.memory(bytes, fit: widget.fit, errorBuilder: (_, _, _) => error),
    );
  }
}

class PrivateTicketFiles extends StatelessWidget {
  const PrivateTicketFiles({super.key, required this.paths, required this.session, this.pdfBuilder});
  final List<String> paths;
  final PrivateUploadSession session;
  final PrivatePdfBuilder? pdfBuilder;

  Widget _thumb(BuildContext context, String path) {
    final pdf = path.toLowerCase().endsWith('.pdf');
    return InkWell(
      onTap: () {
        if (pdf && pdfBuilder == null) {
          ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('افتح التذكرة في بوابة الفني على الويب لعرض ملف PDF.')));
          return;
        }
        Navigator.of(context).push(MaterialPageRoute<void>(
          builder: (_) => Scaffold(
            appBar: AppBar(title: const Text('المرفق')),
            body: pdf
                ? PrivateUploadView(session: session, source: path, pdfBuilder: pdfBuilder)
                : Center(child: InteractiveViewer(child: PrivateUploadView(session: session, source: path))),
          ),
        ));
      },
      child: ClipRRect(
        borderRadius: BorderRadius.circular(8),
        child: SizedBox.square(
          dimension: 72,
          child: pdf ? const Icon(Icons.picture_as_pdf_rounded)
              : PrivateUploadView(session: session, source: path, fit: BoxFit.cover),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) => Wrap(
    spacing: 8, runSpacing: 8,
    children: [for (final path in paths)
      if (PrivateUploadSession.pathFor(path)?.startsWith('/api/uploads/tickets/') == true)
        _thumb(context, path)],
  );
}

/// A disposed account model can still enter a finally block when a stale
/// response is discarded. Do not notify a detached Flutter widget tree.
mixin SessionNotifications on ChangeNotifier {
  bool _detached = false;

  @override
  void notifyListeners() {
    if (!_detached) super.notifyListeners();
  }

  @override
  void dispose() {
    _detached = true;
    super.dispose();
  }
}
