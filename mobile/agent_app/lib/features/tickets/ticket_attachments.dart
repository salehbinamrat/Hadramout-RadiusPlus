import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:printing/printing.dart';
import 'package:salfanet_shared_ui/salfanet_shared_ui.dart' show PrivateTicketFiles;

import '../../core/api/api_client.dart';

/// Daftar path lampiran dari kolom JSON (`["/uploads/tickets/x.jpg"]`) atau list.
List<String> parseAttachments(dynamic raw) {
  if (raw == null) return const [];
  if (raw is List) return raw.map((e) => e.toString()).toList();
  if (raw is String && raw.trim().isNotEmpty) {
    try {
      final d = jsonDecode(raw);
      if (d is List) return d.map((e) => e.toString()).toList();
    } catch (_) {}
  }
  return const [];
}

/// Thumbnail foto/PDF lampiran tiket; path relatif terhadap server.
class TicketAttachments extends StatelessWidget {
  const TicketAttachments({super.key, required this.paths, this.showLabel = false});
  final bool showLabel;
  final List<String> paths;


  @override
  Widget build(BuildContext context) {
    if (paths.isEmpty) return const SizedBox.shrink();
    return Padding(
      padding: EdgeInsets.only(top: showLabel ? 10 : 6),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          if (showLabel) ...[
            Text('المرفقات (${paths.length})', style: Theme.of(context).textTheme.bodySmall),
            const SizedBox(height: 6),
          ],
          PrivateTicketFiles(
            paths: paths,
            session: ApiClient.instance.uploads,
            pdfBuilder: (bytes) => PdfPreview(
              build: (_) async => bytes,
              useActions: false,
              allowPrinting: false,
              allowSharing: false,
            ),
          ),
        ],
      ),
    );
  }
}
